import React, { useState, useCallback } from 'react';
import { ImageUploader } from './components/ImageUploader';
import { ProductCard } from './components/ProductCard';
import { analyzeImage } from './services/geminiService';
import { ProductData, ProcessingState } from './types';
import { CSV_HEADERS, CSV_HEADER_STRING } from './constants';
import { FileDown, Sparkles, AlertCircle, Loader2, Trash2 } from 'lucide-react';

export default function App() {
  const [products, setProducts] = useState<ProductData[]>([]);
  const [processingState, setProcessingState] = useState<ProcessingState>({
    total: 0,
    current: 0,
    status: 'idle',
  });

  const convertFileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        // Strip the data:image/xyz;base64, part if needed by the service, 
        // but analyzeImage extracts the base64 part.
        // However, the `inlineData.data` for gemini expects *only* the base64 string without prefix.
        const base64Data = result.split(',')[1]; 
        resolve(base64Data);
      };
      reader.onerror = (error) => reject(error);
    });
  };

  const processImages = async (files: File[]) => {
    setProcessingState({ total: files.length, current: 0, status: 'processing' });

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const base64Data = await convertFileToBase64(file);
        // We use the full data URL for the preview in the UI
        const previewUrl = URL.createObjectURL(file);
        
        const partialData = await analyzeImage(base64Data, file.type);
        
        const newProduct: ProductData = {
          id: crypto.randomUUID(),
          imagePreview: previewUrl,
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
        setProcessingState((prev) => ({ ...prev, current: i + 1 }));

      } catch (error) {
        console.error(`Error processing file ${file.name}:`, error);
        // Continue to next image even if one fails
      }
    }

    setProcessingState({ total: 0, current: 0, status: 'completed' });
    setTimeout(() => setProcessingState(prev => ({...prev, status: 'idle'})), 2000);
  };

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

  const generateCSV = () => {
    // CSV Logic matching strict WooCommerce format or user provided structure
    // We strictly follow the headers from constants.ts
    const rows = products.map(p => {
      const rowData = {
        post_title: p.post_title,
        post_name: p.post_name,
        post_status: p.post_status,
        sku: p.sku,
        post_content: p.description, // Mapped
        post_excerpt: p.short_description, // Mapped
        downloadable: 'no',
        virtual: 'no',
        visibility: 'visible',
        stock: '', // blank usually means managed or infinite depending on manage_stock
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
        'attribute_data:Color': p.color_options ? `0|1|1` : '', // 0=visible, 1=variation, 1=taxonomy? Adjust based on simple need. Usually '1|1|1' or similar. Using user sample '0|1|1'
        'attribute:Size': p.size_options ? 'Size' : '',
        'attribute_data:Size': p.size_options ? `0|1|1` : '',
      };
      
      // Escape fields with quotes if they contain commas
      return CSV_HEADERS.map(header => {
        let val = (rowData as any)[header] || '';
        // Format attributes values specifically if needed, but here we assume the p.color_options is already piped
        // Actually, we need to inject the Values into the CSV?
        // Wait, the user example has: 
        // attribute:Color -> "Color"
        // attribute_data:Color -> "0|1|1"
        // BUT WHERE ARE THE VALUES? 
        // Ah, looking at user sample: 
        // attribute:Color -> "Color"
        // attribute_data:Color -> "0|1|1"
        // ... Wait, standard WC CSV has 'attribute_name:Color', 'attribute_value:Color', 'attribute_visible:Color', 'attribute_global:Color' usually.
        // But user provided sample: 
        // attribute:Color, attribute_data:Color, attribute:Size, attribute_data:Size
        // AND THEN rows have:
        // "Black | White", "0|1|1", "US 8 | ...", "0|1|1"
        // So `attribute:Color` holds the VALUES. `attribute_data:Color` holds the flags.
        
        if (header === 'attribute:Color') return p.color_options;
        if (header === 'attribute:Size') return p.size_options;

        if (typeof val === 'string' && (val.includes(',') || val.includes('"') || val.includes('\n'))) {
          val = `"${val.replace(/"/g, '""')}"`;
        }
        return val;
      }).join(',');
    });

    const csvContent = [CSV_HEADER_STRING, ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'products_export.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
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
              onClick={generateCSV}
              disabled={products.length === 0 || processingState.status === 'processing'}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all shadow-sm
                ${products.length > 0 && processingState.status !== 'processing'
                  ? 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-indigo-200'
                  : 'bg-gray-200 text-gray-400 cursor-not-allowed'}`}
            >
              <FileDown size={18} />
              Export CSV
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
            onUpload={processImages} 
            disabled={processingState.status === 'processing'} 
          />
        </div>

        {/* Progress Bar */}
        {processingState.status === 'processing' && (
          <div className="max-w-xl mx-auto bg-white rounded-lg p-6 shadow-sm border border-indigo-100 animate-fadeIn">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-indigo-900 flex items-center gap-2">
                <Loader2 className="animate-spin" size={16} />
                Analyzing with Gemini...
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
            <p className="text-xs text-gray-400 mt-2 text-center">
              Generating titles, prices, and SEO descriptions.
            </p>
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
                Review and edit before exporting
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
