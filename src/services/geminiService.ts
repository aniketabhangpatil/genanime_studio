import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import { Character, GeneratedImage } from "../types";

/**
 * Helper to get the API key from various sources.
 * Prioritizes the user-provided key for immediate fix.
 */
export const getApiKey = () => {
  const hardcodedFallback = "AIzaSyDhnX5z0wXLhlHfTPtCNE8_FjsttMV8UV4";
  return process.env.GEMINI_API_KEY || 
         (process.env as any).API_KEY || 
         hardcodedFallback;
};

/**
 * Helper to handle Gemini API errors and provide user-friendly messages.
 */
const handleGeminiError = (error: any) => {
  console.error("Gemini API Error:", error);
  let message = error?.message || String(error);
  
  // Handle JSON error strings
  try {
    const parsed = JSON.parse(message);
    if (parsed.error?.message) message = parsed.error.message;
  } catch (e) {
    // Not JSON, continue
  }

  if (message.includes("429") || message.toLowerCase().includes("quota")) {
    throw new Error("API Quota exceeded. This is often a temporary per-minute limit. Please wait 60 seconds and try again using the 'Retry' button.");
  }
  
  if (message.includes("401") || message.includes("403") || message.toLowerCase().includes("permission") || message.toLowerCase().includes("invalid api key")) {
    throw new Error("API Permission Denied. Your key is recognized but doesn't have access to the 'Generative Language API'. Please enable it at: https://console.cloud.google.com/apis/library/generativelanguage.googleapis.com");
  }

  throw new Error(`AI Generation failed: ${message}`);
};

/**
 * Character Memory System:
 * We use a two-step process to ensure consistency.
 * 1. When a character is created, we use a text model to extract a detailed "Visual Trait Profile".
 * 2. When a scene is generated, we search the prompt for saved character names.
 * 3. If found, we inject the "Visual Trait Profile" into the scene generation prompt.
 */

export const geminiService = {
  /**
   * Generates a detailed visual description of a character from an image.
   * This is the "Memory" part of the system.
   */
  async extractTraits(base64Image: string): Promise<string> {
    try {
      const ai = new GoogleGenAI({ apiKey: getApiKey() });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          {
            parts: [
              {
                text: "Describe this anime character's visual traits in detail for consistent AI image generation. Focus on: hair color/style, eye color/shape, facial features, skin tone, and signature clothing/accessories. Be concise but specific.",
              },
              {
                inlineData: {
                  mimeType: "image/png",
                  data: base64Image,
                },
              },
            ],
          },
        ],
      });

      if (!response.text) {
        console.warn("Gemini returned empty text for traits extraction. Response:", response);
        return "Anime character with distinct features.";
      }

      return response.text;
    } catch (error) {
      console.error("Error in extractTraits:", error);
      return handleGeminiError(error);
    }
  },

  /**
   * Generates an anime character image from a text prompt.
   */
  async generateCharacter(prompt: string): Promise<GeneratedImage> {
    try {
      const ai = new GoogleGenAI({ apiKey: getApiKey() });
      const fullPrompt = `Anime character portrait, high quality, consistent style: ${prompt}. Ensure clear facial features and distinct visual traits.`;
      
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-image",
        contents: {
          parts: [{ text: fullPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: "1:1",
          },
        },
      });

      const imagePart = response.candidates?.[0]?.content?.parts.find((p) => p.inlineData);
      if (!imagePart?.inlineData) {
        console.error("No image part in Gemini response:", response);
        throw new Error("The AI model did not return an image. This might be due to safety filters or a temporary issue.");
      }

      const base64 = imagePart.inlineData.data;
      return {
        url: `data:image/png;base64,${base64}`,
        base64,
        prompt: fullPrompt,
      };
    } catch (error) {
      console.error("Error in generateCharacter:", error);
      return handleGeminiError(error);
    }
  },

  /**
   * Converts an uploaded image into an anime character.
   */
  async generateCharacterFromImage(base64Image: string, prompt?: string): Promise<GeneratedImage> {
    try {
      const ai = new GoogleGenAI({ apiKey: getApiKey() });
      const fullPrompt = `Convert this image into a high-quality anime character. ${prompt || ""}. Maintain the key visual features of the original person/character but in a clean anime art style.`;
      
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-image",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: "image/png",
                data: base64Image,
              },
            },
            { text: fullPrompt },
          ],
        },
        config: {
          imageConfig: {
            aspectRatio: "1:1",
          },
        },
      });

      const imagePart = response.candidates?.[0]?.content?.parts.find((p) => p.inlineData);
      if (!imagePart?.inlineData) {
        console.error("No image part in Gemini response:", response);
        throw new Error("The AI model did not return an image. This might be due to safety filters or a temporary issue.");
      }

      const base64 = imagePart.inlineData.data;
      return {
        url: `data:image/png;base64,${base64}`,
        base64,
        prompt: fullPrompt,
      };
    } catch (error) {
      console.error("Error in generateCharacterFromImage:", error);
      return handleGeminiError(error);
    }
  },

  /**
   * Recall Logic:
   * Detects character names in the scene prompt and injects their traits.
   */
  async generateScene(scenePrompt: string, savedCharacters: Character[]): Promise<GeneratedImage> {
    try {
      const ai = new GoogleGenAI({ apiKey: getApiKey() });
      // 1. Identify which characters are mentioned in the prompt
      const mentionedCharacters = savedCharacters.filter((char) => {
        const regex = new RegExp(`\\b${char.name}\\b`, "i");
        return regex.test(scenePrompt);
      });

      let finalPrompt = "";

      if (mentionedCharacters.length > 0) {
        // 2. Build the consistency-focused prompt
        const traitDescriptions = mentionedCharacters
          .map((char) => `Character "${char.name}" traits: ${char.traits}`)
          .join("\n");

        finalPrompt = `
          Anime style scene generation.
          
          CONSISTENT CHARACTERS TO INCLUDE:
          ${traitDescriptions}
          
          SCENE DESCRIPTION:
          ${scenePrompt}
          
          INSTRUCTIONS:
          - Maintain visual consistency for the mentioned characters using the provided traits.
          - The characters should look exactly like their stored profiles.
          - High quality anime art style, cinematic lighting, detailed background.
        `.trim();
      } else {
        // Fallback for generic scenes
        finalPrompt = `Anime style scene: ${scenePrompt}. High quality, detailed.`;
      }

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-image",
        contents: {
          parts: [{ text: finalPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: "16:9",
          },
        },
      });

      const imagePart = response.candidates?.[0]?.content?.parts.find((p) => p.inlineData);
      if (!imagePart?.inlineData) {
        console.error("No image part in Gemini response:", response);
        throw new Error("The AI model did not return an image. This might be due to safety filters or a temporary issue.");
      }

      const base64 = imagePart.inlineData.data;
      return {
        url: `data:image/png;base64,${base64}`,
        base64,
        prompt: finalPrompt,
      };
    } catch (error) {
      console.error("Error in generateScene:", error);
      return handleGeminiError(error);
    }
  },
  getApiKey,
};



