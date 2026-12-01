export interface Character {
  id: string;
  userId: string;
  name: string;
  imageData: string;
  traits: string; // Detailed description of visual traits for consistency
  originalPrompt?: string;
  createdAt: number;
}

export interface GeneratedImage {
  url: string;
  base64: string;
  prompt: string;
}

export interface Scene {
  id: string;
  userId: string;
  imageData: string;
  prompt: string;
  characterId?: string;
  createdAt: number;
}
