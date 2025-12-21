import React, { useState, useCallback, useEffect, useRef } from 'react';
import JSZip from 'jszip';
import { ImageUploader } from './components/ImageUploader';
import { ProductCard } from './components/ProductCard';
import { analyzeImage } from './services/geminiService';
import { ProductData, ProcessingState } from './types';
import { CSV_HEADERS, CSV_HEADER_STRING } from './constants';
import { processImageForGemini } from './utils/imageUtils';
import { FileDown, Sparkles, AlertCircle, Loader2, Trash2, Layers, Package, Settings, Info } from 'lucide-react';

export default function App() {
  const [products, setProducts] = useState<ProductData[]>([]);
  const [processingState, setProcessingState] = useState<ProcessingState>({
    total: 0,
    current: 0,
    status: 'idle',
  });
  
  // Set default domain to match WordPress/WooCommerce standard uploads folder structure
  // Example: https://meowacc.com/wp-content/uploads/2025/12/
  const [imageBaseUrl, setImageBaseUrl] = useState(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    return `https://meowacc.com/wp-content/uploads/${year}/${month}/`;
  });

  const [isPackaging, setIsPackaging] = useState(false);

  // Queue state
  const [queue, setQueue] = useState<File[]>([]);
  const processingRef = useRef(false);

  // Queue Processor
  useEffect(() => {
    const processNextItem = async () => {
      // Guard: If already processing or queue empty, do nothing
      if (processingRef.current || queue.length === 0) {
        // Check if we just finished a batch
        if (queue.length === 0 && processingState.status === 'processing' && !processingRef.current) {
             setProcessingState(prev => ({ ...prev, status: 'completed' }));
             // Reset to idle after a delay
             setTimeout(() => {
               setProcessingState(prev => {
                 // Only reset if still completed (user hasn't started new batch)
                 return prev.status === 'completed' ? { ...prev, status: 'idle' } : prev;
               });
             }, 2000);
        }
        return;
      }

      processingRef.current = true;
      const file = queue[0];

      try {
        // Create a local preview URL for the UI immediately
        const previewUrl = URL.createObjectURL(file);
        
        // Process and optimize image for API (Resize & Compress)
        const { base64, mimeType } = await processImageForGemini(file);
        
        // Call Gemini API
        const partialData = await analyzeImage(base64, mimeType);
        
        const newProduct: ProductData = {
          id: crypto.randomUUID(),
          imagePreview: previewUrl,
          fileName: file.name, // Store original filename for reference
          post_title: partialData.post_title || 'Untitled Product',
          post_name: partialData.post_name || 'untitled-product',
          post_status: 'publish',
          sku: partialData.sku || `SKU-${Date.now()}`,
          regular_price: partialData.regular_price || '',
          sale_price: partialData.sale_price || '',
          stock_status: 'instock',
          weight: partialData.weight || '',
          length: partialData.length || '',
          width: partialData.width || '',
          height: partialData.height || '',
          tax_product_cat: partialData.tax_product_cat || 'Uncategorized',
          tax_product_tag: partialData.tax_product_tag || '',
          tax_product_brand: partialData.tax_product_brand || '',
          color_options: partialData.color_options || '',
          size_options: partialData.size_options || '',
          description: partialData.description || '',
          short_description: partialData.short_description || '',
        };

        setProducts((prev) => [...prev, newProduct]);
        
        // Update progress
        setProcessingState(prev => ({ ...prev, current: prev.current + 1 }));

      } catch (error) {
        console.error(`Error processing file ${file.name}:`, error);
        // We still increment processed count to keep progress bar moving
        setProcessingState(prev => ({ ...prev, current: prev.current + 1 }));
      } finally {
        // Remove processed item from queue
        setQueue(prev => prev.slice(1));
        processingRef.current = false;
      }
    };

    processNextItem();
  }, [queue, processingState.status]);

  const handleUpload = useCallback((files: File[]) => {
    setProcessingState(prev => {
      const isNewBatch = prev.status === 'idle' || prev.status === 'completed';
      return {
        total: isNewBatch ? files.length : prev.total + files.length,
        current: isNewBatch ? 0 : prev.current,
        status: 'processing'
      };
    });
    setQueue(prev => [...prev, ...files]);
  }, []);

  const handleUpdateProduct = useCallback((id: string, data: Partial<ProductData>) => {
    setProducts((prev) => prev.map(p => p.id === id ? { ...p, ...data } : p));
  }, []);

  const handleRemoveProduct = useCallback((id: string) => {
    setProducts((prev) => prev.filter(p => p.id !== id));
  }, []);

  const handleClearAll = () => {
    if(window.confirm("Are you sure you want to clear all generated data?")) {
      setProducts([]);
    }
  }

  const generatePackage = async () => {
    if (products.length === 0) return;
    setIsPackaging(true);

    try {
      const zip = new JSZip();
      const imgFolder = zip.folder("images");
      
      // We need to fetch the blobs from the object URLs to zip them
      // We also rename them to match the SEO friendly slug
      const processedRows = await Promise.all(products.map(async (p) => {
        // 1. Determine new filename based on slug
        const extension = p.fileName.split('.').pop() || 'jpg';
        const cleanSlug = p.post_name.replace(/[^a-z0-9-]/g, '-').toLowerCase();
        const newFileName = `${cleanSlug}.${extension}`;
        
        // 2. Add image to zip
        try {
          const response = await fetch(p.imagePreview);
          const blob = await response.blob();
          if (imgFolder) {
            imgFolder.file(newFileName, blob);
          }
        } catch (e) {
          console.error(`Failed to pack image for ${p.post_title}`, e);
        }

        // 3. Construct URL for CSV
        // If user provided a base URL, prepend it. Otherwise use simple filename (relative)
        const finalUrl = imageBaseUrl 
          ? `${imageBaseUrl.replace(/\/$/, '')}/${newFileName}`
          : newFileName;

        // 4. Return row data
        return {
          ...p,
          finalImageValue: finalUrl
        };
      }));

      // Generate CSV content
      const rows = processedRows.map(p => {
        const rowData = {
          post_title: p.post_title,
          post_name: p.post_name,
          post_status: p.post_status,
          sku: p.sku,
          images: p.finalImageValue,
          post_content: p.description,
          post_excerpt: p.short_description,
          downloadable: 'no',
          virtual: 'no',
          visibility: 'visible',
          stock: '',
          stock_status: p.stock_status,
          backorders: 'no',
          manage_stock: 'no',
          regular_price: p.regular_price,
          sale_price: p.sale_price,
          weight: p.weight,
          length: p.length,
          width: p.width,
          height: p.height,
          tax_status: 'taxable',
          tax_class: '',
          'tax:product_type': (p.color_options || p.size_options) ? 'variable' : 'simple',
          'tax:product_cat': p.tax_product_cat,
          'tax:product_tag': p.tax_product_tag,
          'tax:product_brand': p.tax_product_brand,
          'attribute:Color': p.color_options ? 'Color' : '',
          'attribute_data:Color': p.color_options ? `0|1|1` : '',
          'attribute:Size': p.size_options ? 'Size' : '',
          'attribute_data:Size': p.size_options ? `0|1|1` : '',
        };
        
        return CSV_HEADERS.map(header => {
          let val = (rowData as any)[header] || '';
          
          if (header === 'attribute:Color') return p.color_options;
          if (header === 'attribute:Size') return p.size_options;

          if (typeof val === 'string' && (val.includes(',') || val.includes('"') || val.includes('\n'))) {
            val = `"${val.replace(/"/g, '""')}"`;
          }
          return val;
        }).join(',');
      });

      const csvContent = [CSV_HEADER_STRING, ...rows].join('\n');
      zip.file("products.csv", csvContent);

      // Generate and download zip
      const content = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(content);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `autocsv_export_${new Date().toISOString().slice(0,10)}.zip`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

    } catch (err) {
      console.error("Failed to generate zip", err);
      alert("Failed to generate zip file.");
    } finally {
      setIsPackaging(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-20">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="bg-indigo-600 p-2 rounded-lg text-white">
              <Sparkles size={20} />
            </div>
            <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-purple-600">
              AutoCSV <span className="text-gray-400 font-normal text-sm ml-2">Powered by Gemini</span>
            </h1>
          </div>
          <div className="flex items-center gap-4">
             {products.length > 0 && (
              <button
                onClick={handleClearAll}
                className="text-sm text-red-500 hover:text-red-700 font-medium flex items-center gap-2 px-3 py-2 rounded-md hover:bg-red-50 transition-colors"
              >
                <Trash2 size={16} />
                Clear
              </button>
            )}
            <button
              onClick={generatePackage}
              disabled={products.length === 0 || (processingState.status === 'processing' && queue.length > 0) || isPackaging}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all shadow-sm
                ${products.length > 0 && !isPackaging && !(processingState.status === 'processing' && queue.length > 0)
                  ? 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-indigo-200'
                  : 'bg-gray-200 text-gray-400 cursor-not-allowed'}`}
            >
              {isPackaging ? <Loader2 className="animate-spin" size={18} /> : <Package size={18} />}
              {isPackaging ? 'Zipping...' : 'Download ZIP'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        
        {/* Intro / Empty State */}
        {products.length === 0 && processingState.status === 'idle' && (
           <div className="text-center py-12">
             <h2 className="text-3xl font-bold text-gray-900 mb-4">Populate your store in seconds</h2>
             <p className="text-lg text-gray-600 max-w-2xl mx-auto mb-8">
               Upload product photos. We'll use AI to identify the item, write SEO-friendly descriptions, 
               estimate prices, and format everything for a one-click CSV import.
             </p>
           </div>
        )}

        {/* Uploader */}
        <div className="max-w-3xl mx-auto">
          <ImageUploader 
            onUpload={handleUpload} 
            disabled={false} // Always allow uploading to queue
          />
        </div>

        {/* Configuration Panel (Only visible when items exist) */}
        {products.length > 0 && (
          <div className="max-w-3xl mx-auto bg-white p-4 rounded-lg border border-gray-200 shadow-sm flex flex-col md:flex-row gap-4 items-start md:items-center justify-between">
             <div className="flex items-center gap-3">
               <div className="bg-indigo-50 p-2 rounded-md text-indigo-600">
                 <Settings size={20} />
               </div>
               <div>
                 <h3 className="text-sm font-semibold text-gray-900">Image Hosting Configuration</h3>
                 <p className="text-xs text-gray-500">How should image URLs appear in the CSV?</p>
               </div>
             </div>
             
             <div className="flex-grow max-w-md w-full relative group">
                <input
                  type="text"
                  placeholder={`e.g. https://meowacc.com/wp-content/uploads/${new Date().getFullYear()}/${String(new Date().getMonth()+1).padStart(2,'0')}/`}
                  value={imageBaseUrl}
                  onChange={(e) => setImageBaseUrl(e.target.value)}
                  className="w-full pl-3 pr-8 py-2 text-sm border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 group-hover:text-gray-600 cursor-help" title="The folder where you will upload the ZIP contents. Default matches standard WordPress organization.">
                  <Info size={16} />
                </div>
             </div>
          </div>
        )}

        {/* Progress Bar & Queue Status */}
        {processingState.status === 'processing' && (
          <div className="max-w-xl mx-auto bg-white rounded-lg p-6 shadow-sm border border-indigo-100 animate-fadeIn">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-indigo-900 flex items-center gap-2">
                <Loader2 className="animate-spin" size={16} />
                {queue.length > 0 ? 'Analyzing with Gemini...' : 'Finalizing...'}
              </span>
              <span className="text-sm font-medium text-indigo-600">
                {processingState.current} / {processingState.total}
              </span>
            </div>
            <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
              <div 
                className="bg-indigo-600 h-2 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${(processingState.current / processingState.total) * 100}%` }}
              />
            </div>
            <div className="flex justify-between items-center mt-2">
               <p className="text-xs text-gray-400">
                Generating titles, prices, and SEO descriptions.
              </p>
              {queue.length > 0 && (
                <div className="flex items-center gap-1 text-xs text-indigo-500 font-medium bg-indigo-50 px-2 py-1 rounded-full">
                  <Layers size={12} />
                  {queue.length} in queue
                </div>
              )}
            </div>
          </div>
        )}

        {/* Product List */}
        {products.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-gray-900">
                Generated Products ({products.length})
              </h2>
              <span className="text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded">
                Review and edit before downloading package
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4">
              {products.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onUpdate={handleUpdateProduct}
                  onRemove={handleRemoveProduct}
                />
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="text-center py-8 text-gray-400 text-sm">
        <p>AutoCSV &copy; {new Date().getFullYear()}. Privacy: Images are processed by Gemini API and not stored.</p>
      </footer>
    </div>
  );
}