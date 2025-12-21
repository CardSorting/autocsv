import { GoogleGenAI, Type } from "@google/genai";
import { ProductData } from "../types";

const SYSTEM_INSTRUCTION = `
You are an expert e-commerce product manager and SEO specialist.
Your task is to analyze product images and extract structured data suitable for a WooCommerce CSV import.
For each image:
1. Identify the product name (creative and unique).
2. Generate a URL-friendly slug.
3. Write a compelling, SEO-friendly product description (HTML allowed) and a short excerpt.
4. Estimate a realistic regular price and sale price. Return ONLY the number (e.g., "29.99"), no currency symbols. If unsure, pick a single specific realistic value, do NOT return a range.
5. Detect colors and sizes if applicable (e.g., for shoes, clothes). If not applicable, leave empty.
6. Categorize the product and generate relevant tags.
7. Estimate physical dimensions (weight, length, width, height) if possible, or leave blank.
8. Generate a unique SKU format like 'GEN-[RANDOM]'.

Return the data strictly in the requested JSON format.
`;

const getGeminiClient = () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    throw new Error("API Key is missing. Please set process.env.API_KEY.");
  }
  return new GoogleGenAI({ apiKey });
};

const sanitizePrice = (price: string | undefined): string => {
  if (!price) return '';
  // Match the first valid number sequence (integer or decimal)
  // This handles "$19.99" -> "19.99", "10 USD" -> "10", "10-20" -> "10"
  const match = price.match(/(\d+(\.\d{1,2})?)/);
  return match ? match[0] : '';
};

export const analyzeImage = async (base64Image: string, mimeType: string): Promise<Partial<ProductData>> => {
  const ai = getGeminiClient();

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Image
            }
          },
          {
            text: "Analyze this product image and generate e-commerce data."
          }
        ]
      },
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            post_title: { type: Type.STRING },
            post_name: { type: Type.STRING },
            sku: { type: Type.STRING },
            regular_price: { type: Type.STRING },
            sale_price: { type: Type.STRING },
            weight: { type: Type.STRING },
            length: { type: Type.STRING },
            width: { type: Type.STRING },
            height: { type: Type.STRING },
            tax_product_cat: { type: Type.STRING },
            tax_product_tag: { type: Type.STRING },
            tax_product_brand: { type: Type.STRING },
            color_options: { type: Type.STRING, description: "Pipe separated colors e.g. Red | Blue" },
            size_options: { type: Type.STRING, description: "Pipe separated sizes e.g. S | M | L" },
            description: { type: Type.STRING, description: "Long SEO description, HTML allowed" },
            short_description: { type: Type.STRING, description: "Short sales pitch" },
          },
          required: ["post_title", "post_name", "sku", "description", "short_description", "tax_product_cat"],
        }
      }
    });

    if (response.text) {
      const data = JSON.parse(response.text);
      // Sanitize prices
      if (data.regular_price) data.regular_price = sanitizePrice(data.regular_price);
      if (data.sale_price) data.sale_price = sanitizePrice(data.sale_price);
      return data;
    }
    throw new Error("No data returned from Gemini");

  } catch (error) {
    console.error("Gemini Analysis Error:", error);
    throw error;
  }
};