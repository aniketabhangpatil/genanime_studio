/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import { 
  Plus, 
  Library, 
  Image as ImageIcon, 
  Upload, 
  Sparkles, 
  Save, 
  Trash2, 
  Loader2, 
  ChevronRight, 
  History,
  User,
  X,
  CheckCircle2,
  Info,
  LogOut,
  LogIn,
  Download,
  AlertTriangle
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { 
  onAuthStateChanged, 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut, 
  User as FirebaseUser 
} from "firebase/auth";
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  setDoc,
  deleteDoc, 
  doc, 
  orderBy
} from "firebase/firestore";
import { auth, db } from "./firebase";
import { Character, GeneratedImage, Scene } from "./types";
import { geminiService } from "./services/geminiService";

// --- Error Handling ---
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export default function App() {
  // --- State ---
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [activeTab, setActiveTab] = useState<"create" | "library" | "scenes">("create");
  
  // Generation States
  const [isGenerating, setIsGenerating] = useState(false);
  const [currentGeneration, setCurrentGeneration] = useState<(GeneratedImage & { traits?: string }) | null>(null);
  const [isExtractingTraits, setIsExtractingTraits] = useState(false);
  const [newCharacterName, setNewCharacterName] = useState("");
  const [creationMethod, setCreationMethod] = useState<"prompt" | "upload">("prompt");
  const [promptInput, setPromptInput] = useState("");
  const [sceneInput, setSceneInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<{ id: string, type: 'character' | 'scene' } | null>(null);

  // --- Refs ---
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [lastUploadedBase64, setLastUploadedBase64] = useState<string | null>(null);

  // --- Effects ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setIsAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) {
      setCharacters([]);
      setScenes([]);
      return;
    }

    // Sync Characters
    const charQuery = query(
      collection(db, "characters"),
      where("userId", "==", user.uid),
      orderBy("createdAt", "desc")
    );

    const unsubscribeChars = onSnapshot(charQuery, (snapshot) => {
      const chars = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Character));
      setCharacters(chars);
    }, (error) => handleFirestoreError(error, OperationType.LIST, "characters"));

    // Sync Scenes
    const sceneQuery = query(
      collection(db, "scenes"),
      where("userId", "==", user.uid),
      orderBy("createdAt", "desc")
    );

    const unsubscribeScenes = onSnapshot(sceneQuery, (snapshot) => {
      const scns = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Scene));
      setScenes(scns);
    }, (error) => handleFirestoreError(error, OperationType.LIST, "scenes"));

    return () => {
      unsubscribeChars();
      unsubscribeScenes();
    };
  }, [user]);

  // --- Handlers ---
  
  const compressImage = async (base64: string, maxWidth = 1024, quality = 0.8): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.src = `data:image/png;base64,${base64}`;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = (maxWidth / width) * height;
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error("Canvas context failed"));
        
        ctx.drawImage(img, 0, 0, width, height);
        // Use jpeg for better compression
        const compressedBase64 = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        resolve(compressedBase64);
      };
      img.onerror = reject;
    });
  };

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (err) {
      setError("Failed to sign in. Please try again.");
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setActiveTab("create");
    } catch (err) {
      setError("Failed to sign out.");
    }
  };

  const handleGenerateCharacter = async () => {
    if (!promptInput.trim()) return;
    setIsGenerating(true);
    setError(null);
    try {
      const result = await geminiService.generateCharacter(promptInput);
      setCurrentGeneration(result);
      
      // Removed background trait extraction to save API quota.
      // Traits will be extracted when the user clicks "Save to Vault".
    } catch (err: any) {
      setError(err.message || "Failed to generate character. Please try again.");
      console.error(err);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement> | string) => {
    let base64: string;
    
    if (typeof e === 'string') {
      base64 = e;
    } else {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      const promise = new Promise<string>((resolve) => {
        reader.onload = (event) => resolve((event.target?.result as string).split(",")[1]);
        reader.readAsDataURL(file);
      });
      base64 = await promise;
    }

    setLastUploadedBase64(base64);
    setIsGenerating(true);
    setError(null);
    try {
      const result = await geminiService.generateCharacterFromImage(base64);
      setCurrentGeneration(result);

      // Removed background trait extraction to save API quota.
      // Traits will be extracted when the user clicks "Save to Vault".
    } catch (err: any) {
      setError(err.message || "Failed to process image. Please try again.");
      console.error(err);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveCharacter = async () => {
    if (!currentGeneration || !newCharacterName.trim() || !user) return;
    
    console.log("Starting character save process...");
    setIsGenerating(true);
    try {
      // 1. Compress image and ensure traits are ready in parallel
      console.log("Compressing image and extracting traits...");
      
      const [compressedBase64, traits] = await Promise.all([
        compressImage(currentGeneration.base64, 800, 0.7), // Slightly more aggressive compression for Firestore
        currentGeneration.traits ? Promise.resolve(currentGeneration.traits) : geminiService.extractTraits(currentGeneration.base64)
      ]);

      // 2. Prepare metadata with required 'id' field and base64 imageData
      const charDocRef = doc(collection(db, "characters"));
      const charData = {
        id: charDocRef.id,
        userId: user.uid,
        name: newCharacterName.trim(),
        imageData: compressedBase64,
        traits,
        originalPrompt: currentGeneration.prompt,
        createdAt: Date.now(),
      };

      // 3. Save to Firestore
      console.log("Saving to Firestore collection 'characters'...");
      await setDoc(charDocRef, charData);
      console.log("Firestore save successful!");
      
      setNewCharacterName("");
      setCurrentGeneration(null);
      setSuccessMessage(`Character "${charData.name}" saved successfully!`);
      setTimeout(() => setSuccessMessage(null), 3000);
    } catch (err: any) {
      console.error("Error in handleSaveCharacter:", err);
      // Only use handleFirestoreError for actual Firestore errors
      if (err.code || err.message?.includes("permission")) {
        handleFirestoreError(err, OperationType.CREATE, "characters");
      }
      setError(err.message || "Failed to save character. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateScene = async () => {
    if (!sceneInput.trim() || !user) return;
    console.log("Starting scene generation and save process...");
    setIsGenerating(true);
    setError(null);
    try {
      const result = await geminiService.generateScene(sceneInput, characters);
      
      // 1. Compress scene image
      console.log("Compressing scene image...");
      const compressedBase64 = await compressImage(result.base64, 1024, 0.7);

      // 2. Prepare scene data with required 'id' field and base64 imageData
      const sceneDocRef = doc(collection(db, "scenes"));
      const sceneData = {
        id: sceneDocRef.id,
        userId: user.uid,
        imageData: compressedBase64,
        prompt: sceneInput,
        createdAt: Date.now(),
      };

      // 3. Save to Firestore
      console.log("Saving scene to Firestore collection 'scenes'...");
      await setDoc(sceneDocRef, sceneData);
      console.log("Scene save successful!");
      
      setSceneInput("");
    } catch (err: any) {
      console.error("Error in handleGenerateScene:", err);
      if (err.code || err.message?.includes("permission")) {
        handleFirestoreError(err, OperationType.CREATE, "scenes");
      }
      setError(err.message || "Failed to generate scene. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const deleteCharacter = async (id: string) => {
    try {
      await deleteDoc(doc(db, "characters", id));
      setDeleteConfirmId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `characters/${id}`);
    }
  };

  const deleteScene = async (id: string) => {
    try {
      await deleteDoc(doc(db, "scenes", id));
      setDeleteConfirmId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `scenes/${id}`);
    }
  };

  const handleDownload = (dataOrUrl: string, filename: string) => {
    const link = document.createElement("a");
    // Check if it's already a full URL or data URL
    if (dataOrUrl.startsWith('http') || dataOrUrl.startsWith('data:')) {
      link.href = dataOrUrl;
    } else {
      // Assume it's raw base64 data
      link.href = `data:image/jpeg;base64,${dataOrUrl}`;
    }
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // --- Render Helpers ---

  const renderCreate = () => (
    <div className="space-y-8">
      <div className="glass-card rounded-[2.5rem] p-8 md:p-12">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
          <h2 className="text-3xl font-display font-bold text-slate-100 flex items-center gap-4">
            <div className="p-3 bg-accent-500/10 rounded-2xl">
              <Plus className="w-7 h-7 text-accent-400" />
            </div>
            Create Character
          </h2>
          
          <div className="flex gap-1 p-1 bg-slate-900 rounded-2xl w-fit border border-slate-800">
            <button 
              onClick={() => setCreationMethod("prompt")}
              className={`px-6 py-2 rounded-xl text-sm font-bold transition-all duration-300 ${creationMethod === "prompt" ? "bg-slate-800 text-accent-400 shadow-sm" : "text-slate-500 hover:text-slate-400"}`}
            >
              Prompt
            </button>
            <button 
              onClick={() => setCreationMethod("upload")}
              className={`px-6 py-2 rounded-xl text-sm font-bold transition-all duration-300 ${creationMethod === "upload" ? "bg-slate-800 text-accent-400 shadow-sm" : "text-slate-500 hover:text-slate-400"}`}
            >
              Upload
            </button>
          </div>
        </div>

        {creationMethod === "prompt" ? (
          <div className="space-y-6">
            <textarea 
              placeholder="Describe your character (e.g., A brave samurai girl with blue hair and silver armor...)"
              className="input-field h-44 resize-none"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
            />
            <button 
              onClick={handleGenerateCharacter}
              disabled={isGenerating || !promptInput.trim()}
              className="w-full py-5 bg-accent-600 hover:bg-accent-700 disabled:bg-slate-800 disabled:text-slate-600 text-white rounded-2xl font-bold flex items-center justify-center gap-3 transition-all shadow-xl shadow-accent-500/10 premium-button"
            >
              {isGenerating ? <Loader2 className="w-6 h-6 animate-spin" /> : <Sparkles className="w-6 h-6" />}
              <span className="text-lg">Generate Character</span>
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div 
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-64 border-2 border-dashed border-slate-800 rounded-[2rem] flex flex-col items-center justify-center gap-4 cursor-pointer hover:border-accent-500 hover:bg-accent-500/5 transition-all group relative overflow-hidden"
            >
              <div className="p-5 bg-slate-900 rounded-2xl group-hover:bg-accent-500/10 transition-all">
                <Upload className="w-8 h-8 text-slate-500 group-hover:text-accent-400" />
              </div>
              <div className="text-center">
                <p className="text-slate-200 font-bold text-lg">Click to upload photo</p>
                <p className="text-sm text-slate-500">We'll convert it to anime style</p>
              </div>
              <input 
                type="file" 
                ref={fileInputRef} 
                className="hidden" 
                accept="image/*" 
                onChange={handleFileUpload}
              />
            </div>
            {isGenerating && (
              <div className="flex items-center justify-center gap-3 text-accent-400 font-bold py-8 bg-accent-500/5 rounded-2xl">
                <Loader2 className="w-6 h-6 animate-spin" />
                Processing Image...
              </div>
            )}
          </div>
        )}
      </div>

      <AnimatePresence>
        {currentGeneration && (
          <motion.div 
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="glass-card rounded-[2.5rem] overflow-hidden"
          >
            <div className="grid md:grid-cols-2 gap-0">
              <div className="aspect-square bg-slate-900 relative group">
                <img 
                  src={currentGeneration.url} 
                  alt="Generated Character" 
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-6 right-6 flex gap-3">
                  <button 
                    onClick={() => handleDownload(currentGeneration.url, `${newCharacterName || 'character'}_preview.png`)}
                    className="p-3 bg-slate-800/90 hover:bg-slate-800 text-slate-100 rounded-2xl shadow-xl transition-all border border-slate-700"
                    title="Download Preview"
                  >
                    <Download className="w-6 h-6" />
                  </button>
                  <button 
                    onClick={() => setCurrentGeneration(null)}
                    className="p-3 bg-slate-800/90 hover:bg-slate-800 text-slate-100 rounded-2xl shadow-xl transition-all border border-slate-700"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>
              </div>
              <div className="p-10 md:p-14 flex flex-col justify-center space-y-10">
                <div className="space-y-4">
                  <h3 className="text-4xl font-display font-bold text-slate-100">Preview</h3>
                  <p className="text-slate-400 text-lg leading-relaxed">Name your character to save them to your vault.</p>
                </div>
                
                <div className="space-y-8">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between px-1">
                      <label className="text-[10px] font-bold text-slate-500 uppercase tracking-[0.2em]">Character Name</label>
                      {isExtractingTraits && (
                        <div className="flex items-center gap-2 text-[10px] text-accent-400 font-bold uppercase animate-pulse bg-accent-500/10 px-3 py-1 rounded-full">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Analyzing...
                        </div>
                      )}
                      {!isExtractingTraits && currentGeneration.traits && (
                        <div className="flex items-center gap-2 text-[10px] text-emerald-400 font-bold uppercase bg-emerald-500/10 px-3 py-1 rounded-full">
                          <CheckCircle2 className="w-3 h-3" />
                          Traits Ready
                        </div>
                      )}
                    </div>
                    <input 
                      type="text" 
                      placeholder="e.g. Aiko, Kael, etc."
                      className="input-field text-xl font-semibold"
                      value={newCharacterName}
                      onChange={(e) => setNewCharacterName(e.target.value)}
                    />
                  </div>
                  
                  <div className="flex gap-4">
                    <button 
                      onClick={handleSaveCharacter}
                      disabled={!newCharacterName.trim() || isGenerating}
                      className="flex-1 py-5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-800 disabled:text-slate-600 text-white rounded-2xl font-bold flex items-center justify-center gap-3 transition-all shadow-xl shadow-emerald-500/10 premium-button"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="w-6 h-6 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-6 h-6" />
                          <span>Save to Vault</span>
                        </>
                      )}
                    </button>
                    <button 
                      onClick={() => setCurrentGeneration(null)}
                      className="px-8 py-5 bg-slate-800 text-slate-300 hover:bg-slate-700 rounded-2xl font-bold transition-all"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  const renderLibrary = () => (
    <div className="space-y-12">
      <div className="flex items-center justify-between">
        <h2 className="text-3xl font-display font-bold text-slate-100 flex items-center gap-4">
          <div className="p-3 bg-accent-500/10 rounded-2xl">
            <Library className="w-7 h-7 text-accent-400" />
          </div>
          Character Vault
        </h2>
        <span className="px-5 py-2 bg-slate-900 text-accent-400 text-[10px] font-bold rounded-full uppercase tracking-[0.2em] border border-slate-800 shadow-sm">
          {characters.length} Characters
        </span>
      </div>

      {characters.length === 0 ? (
        <div className="glass-card rounded-[3rem] p-20 text-center space-y-8 border-dashed border-2 border-slate-800 bg-transparent shadow-none">
          <div className="w-24 h-24 bg-slate-900 rounded-[2rem] flex items-center justify-center mx-auto shadow-inner">
            <User className="w-12 h-12 text-slate-700" />
          </div>
          <div className="space-y-3">
            <h3 className="text-2xl font-bold text-slate-100">Your vault is empty</h3>
            <p className="text-slate-400 max-w-xs mx-auto text-lg">Generate or upload your first character to see them here.</p>
          </div>
          <button 
            onClick={() => setActiveTab("create")}
            className="px-10 py-4 bg-accent-600 text-white rounded-2xl font-bold hover:bg-accent-700 transition-all shadow-xl shadow-accent-900/20 premium-button"
          >
            Create Now
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-10">
          {characters.map((char) => (
            <motion.div 
              key={char.id}
              layout
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="group bg-slate-900/50 rounded-[2.5rem] overflow-hidden border border-slate-800/50 shadow-sm hover:shadow-2xl transition-all duration-500 glass-card"
            >
              <div className="aspect-[4/5] relative overflow-hidden">
                <img 
                  src={`data:image/jpeg;base64,${char.imageData}`} 
                  alt={char.name} 
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-1000"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent opacity-0 group-hover:opacity-100 transition-all duration-500 flex flex-col justify-end p-8 gap-4">
                  <div className="flex gap-3">
                    <button 
                      onClick={() => handleDownload(char.imageData, `${char.name}_character.png`)}
                      className="flex-1 py-3 bg-white/10 hover:bg-white text-white hover:text-slate-950 rounded-xl backdrop-blur-md transition-all border border-white/20 font-bold text-sm flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      Save
                    </button>
                    <button 
                      onClick={() => setDeleteConfirmId({ id: char.id, type: 'character' })}
                      className="p-3 bg-white/10 hover:bg-red-500 text-white rounded-xl backdrop-blur-md transition-all border border-white/20"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="p-8 flex items-center justify-between bg-transparent">
                <div>
                  <h3 className="font-bold text-slate-100 text-xl tracking-tight">{char.name}</h3>
                  <p className="text-[10px] text-slate-500 uppercase tracking-[0.2em] mt-1.5 font-bold">
                    {new Date(char.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
                <button 
                  onClick={() => {
                    setSceneInput(`A scene with ${char.name} `);
                    setActiveTab("scenes");
                  }}
                  className="p-4 text-accent-400 bg-slate-900 hover:bg-accent-500/10 rounded-2xl transition-all shadow-sm border border-slate-800"
                  title="Generate scene"
                >
                  <Sparkles className="w-6 h-6" />
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );

  const renderScenes = () => (
    <div className="space-y-12">
      <div className="glass-card rounded-[2.5rem] p-8 md:p-12">
        <h2 className="text-3xl font-display font-bold text-slate-100 mb-10 flex items-center gap-4">
          <div className="p-3 bg-accent-500/10 rounded-2xl">
            <ImageIcon className="w-7 h-7 text-accent-400" />
          </div>
          Scene Generator
        </h2>

        <div className="space-y-8">
          <div className="relative">
            <textarea 
              placeholder="Describe the scene (e.g. Aiko in a cyberpunk city at night, neon lights reflecting in puddles...)"
              className="input-field h-44 resize-none"
              value={sceneInput}
              onChange={(e) => setSceneInput(e.target.value)}
            />
            <div className="absolute bottom-5 right-5 hidden md:flex">
              {characters.length > 0 && (
                <div className="flex items-center gap-2 px-4 py-2 bg-slate-900/80 backdrop-blur-md text-slate-400 rounded-xl text-[10px] font-bold border border-slate-800 shadow-sm uppercase tracking-wider">
                  <Info className="w-3 h-3 text-accent-400" />
                  Use character names for consistency
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3 px-1">
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-[0.2em]">Quick Add Characters</p>
            <div className="flex flex-wrap gap-2">
              {characters.slice(0, 10).map(char => (
                <button 
                  key={char.id}
                  onClick={() => setSceneInput(prev => `${prev}${prev.endsWith(' ') ? '' : ' '}${char.name} `)}
                  className="px-4 py-2 bg-slate-900 hover:bg-accent-600 text-slate-300 hover:text-white border border-slate-800 hover:border-accent-600 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-sm"
                >
                  <User className="w-3 h-3" />
                  {char.name}
                </button>
              ))}
              {characters.length > 10 && <span className="text-xs text-slate-500 self-center font-bold px-2">+{characters.length - 10} more</span>}
            </div>
          </div>

          <button 
            onClick={handleGenerateScene}
            disabled={isGenerating || !sceneInput.trim()}
            className="w-full py-5 bg-accent-600 hover:bg-accent-700 disabled:bg-slate-800 text-white rounded-2xl font-bold flex items-center justify-center gap-3 transition-all shadow-xl shadow-accent-900/20 premium-button"
          >
            {isGenerating ? <Loader2 className="w-6 h-6 animate-spin" /> : <Sparkles className="w-6 h-6" />}
            <span className="text-lg">Generate Scene</span>
          </button>
        </div>
      </div>

      <div className="space-y-10">
        <h3 className="text-2xl font-display font-bold text-slate-100 flex items-center gap-4">
          <div className="p-2.5 bg-slate-900 rounded-2xl border border-slate-800">
            <History className="w-6 h-6 text-slate-400" />
          </div>
          Recent Scenes
        </h3>

        {scenes.length === 0 ? (
          <div className="text-center py-24 glass-card rounded-[3rem] border-dashed border-2 border-slate-800 bg-transparent shadow-none text-slate-500 font-bold text-lg">
            No scenes generated yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
            {scenes.map((scene) => (
              <motion.div 
                key={scene.id}
                initial={{ opacity: 0, y: 40 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-slate-900/50 rounded-[2.5rem] overflow-hidden border border-slate-800/50 shadow-lg group hover:shadow-2xl transition-all duration-500 glass-card"
              >
                <div className="aspect-video relative overflow-hidden">
                  <img 
                    src={`data:image/jpeg;base64,${scene.imageData}`} 
                    alt="Generated Scene" 
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-1000"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 flex items-end justify-end p-8 gap-3">
                    <button 
                      onClick={() => {
                        const mentionedChar = characters.find(c => scene.prompt.toLowerCase().includes(c.name.toLowerCase()));
                        const filename = mentionedChar ? `${mentionedChar.name}_scene.png` : 'generated_scene.png';
                        handleDownload(scene.imageData, filename);
                      }}
                      className="p-4 bg-white/10 hover:bg-white text-white hover:text-slate-950 rounded-2xl shadow-xl transition-all border border-white/20 backdrop-blur-md"
                      title="Download Scene"
                    >
                      <Download className="w-5 h-5" />
                    </button>
                    <button 
                      onClick={() => setDeleteConfirmId({ id: scene.id, type: 'scene' })}
                      className="p-4 bg-white/10 hover:bg-red-500 text-white rounded-2xl shadow-xl transition-all border border-white/20 backdrop-blur-md"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
                <div className="p-10">
                  <p className="text-slate-200 text-xl italic leading-relaxed font-medium">"{scene.prompt}"</p>
                  <div className="mt-8 pt-8 border-t border-slate-800 flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 uppercase tracking-[0.2em] font-bold">
                      {new Date(scene.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <div className="flex items-center gap-2 text-emerald-400 text-[10px] font-bold uppercase tracking-[0.2em] bg-emerald-500/10 px-4 py-1.5 rounded-full border border-emerald-500/20">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Consistent
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const renderLogin = () => (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 bg-slate-950 text-slate-100">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 30 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-slate-900 p-12 md:p-16 rounded-[3rem] shadow-[0_32px_64px_-12px_rgba(0,0,0,0.5)] border border-slate-800 max-w-lg w-full text-center space-y-12 relative overflow-hidden glass-card"
      >
        <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-accent-400 via-indigo-500 to-purple-500"></div>
        
        <div className="w-28 h-28 bg-accent-600 rounded-[2.5rem] flex items-center justify-center shadow-2xl shadow-accent-900/40 mx-auto transform -rotate-6">
          <Sparkles className="w-14 h-14 text-white" />
        </div>
        
        <div className="space-y-4">
          <h2 className="text-5xl font-display font-bold text-slate-100 tracking-tight">GenAnime Studio</h2>
          <p className="text-slate-400 text-xl leading-relaxed max-w-xs mx-auto">Create and save consistent anime characters with AI.</p>
        </div>

        <button 
          onClick={handleLogin}
          className="w-full py-6 bg-slate-950 border-2 border-slate-800 hover:border-accent-600 hover:bg-accent-500/10 text-slate-200 font-bold rounded-2xl flex items-center justify-center gap-4 transition-all group shadow-sm hover:shadow-xl"
        >
          <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-8 h-8" alt="Google" />
          <span className="text-xl">Continue with Google</span>
        </button>

        <div className="pt-6">
          <div className="flex items-center justify-center gap-2 text-[10px] text-slate-500 uppercase tracking-[0.3em] font-bold">
            <span className="w-8 h-[1px] bg-slate-800"></span>
            Secure Cloud Storage
            <span className="w-8 h-[1px] bg-slate-800"></span>
          </div>
        </div>
      </motion.div>
    </div>
  );

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-10 h-10 text-accent-500 animate-spin" />
          <p className="text-slate-400 font-medium animate-pulse">Initializing Vault...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 font-sans text-slate-100 selection:bg-accent-500/30 selection:text-accent-200">
      {/* --- Header --- */}
      <header className="sticky top-0 z-40 bg-slate-900/40 backdrop-blur-2xl border-b border-slate-800/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-24 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-accent-600 rounded-2xl flex items-center justify-center shadow-xl shadow-accent-900/40 transform -rotate-3">
              <Sparkles className="w-7 h-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-display font-bold text-slate-100 tracking-tight">GenAnime <span className="text-accent-400">Studio</span></h1>
              <p className="text-[10px] text-slate-500 font-bold uppercase tracking-[0.3em]">Consistency Engine</p>
            </div>
          </div>

          {user && (
            <nav className="hidden md:flex items-center gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
              <button 
                onClick={() => setActiveTab("create")}
                className={`nav-item ${activeTab === "create" ? "bg-slate-800 text-accent-400 shadow-sm" : "text-slate-500 hover:text-slate-300"}`}
              >
                <Plus className="w-4 h-4" />
                Create
              </button>
              <button 
                onClick={() => setActiveTab("library")}
                className={`nav-item ${activeTab === "library" ? "bg-slate-800 text-accent-400 shadow-sm" : "text-slate-500 hover:text-slate-300"}`}
              >
                <Library className="w-4 h-4" />
                Vault
              </button>
              <button 
                onClick={() => setActiveTab("scenes")}
                className={`nav-item ${activeTab === "scenes" ? "bg-slate-800 text-accent-400 shadow-sm" : "text-slate-500 hover:text-slate-300"}`}
              >
                <ImageIcon className="w-4 h-4" />
                Scenes
              </button>
            </nav>
          )}

          <div className="flex items-center gap-4">
            <div className="hidden lg:flex items-center gap-2 px-4 py-2 bg-slate-900 rounded-xl border border-slate-800">
              <div className={`w-2 h-2 rounded-full ${geminiService.getApiKey() ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]'}`} />
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                API {geminiService.getApiKey() ? 'Active' : 'Missing'}
              </span>
            </div>
            {user ? (
              <>
                <div className="hidden sm:block text-right">
                  <p className="text-sm font-bold text-slate-100">{user.displayName}</p>
                  <button onClick={handleLogout} className="text-[10px] text-accent-400 font-bold uppercase tracking-widest hover:text-accent-300 flex items-center gap-1 ml-auto mt-0.5">
                    <LogOut className="w-3 h-3" />
                    Sign Out
                  </button>
                </div>
                <div className="w-12 h-12 rounded-2xl overflow-hidden border-2 border-slate-800 shadow-md">
                  <img src={user.photoURL || ""} alt={user.displayName || ""} className="w-full h-full object-cover" />
                </div>
              </>
            ) : (
              <button 
                onClick={handleLogin}
                className="px-8 py-3 bg-accent-600 text-white rounded-2xl text-sm font-bold hover:bg-accent-700 transition-all flex items-center gap-2 shadow-lg shadow-accent-900/40"
              >
                <LogIn className="w-4 h-4" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* --- Main Content --- */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 bg-slate-950">
        {!user ? renderLogin() : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
            >
              {activeTab === "create" && renderCreate()}
              {activeTab === "library" && renderLibrary()}
              {activeTab === "scenes" && renderScenes()}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* --- Mobile Nav --- */}
      {user && (
        <div className="md:hidden fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-slate-900/80 backdrop-blur-2xl border border-slate-800 rounded-[2rem] shadow-2xl p-2.5 flex gap-2">
          <button 
            onClick={() => setActiveTab("create")}
            className={`p-4 rounded-2xl transition-all duration-300 ${activeTab === "create" ? "bg-accent-600 text-white shadow-lg shadow-accent-900/40" : "text-slate-500"}`}
          >
            <Plus className="w-7 h-7" />
          </button>
          <button 
            onClick={() => setActiveTab("library")}
            className={`p-4 rounded-2xl transition-all duration-300 ${activeTab === "library" ? "bg-accent-600 text-white shadow-lg shadow-accent-900/40" : "text-slate-500"}`}
          >
            <Library className="w-7 h-7" />
          </button>
          <button 
            onClick={() => setActiveTab("scenes")}
            className={`p-4 rounded-2xl transition-all duration-300 ${activeTab === "scenes" ? "bg-accent-600 text-white shadow-lg shadow-accent-900/40" : "text-slate-500"}`}
          >
            <ImageIcon className="w-7 h-7" />
          </button>
        </div>
      )}

      {/* --- Notifications & Modals --- */}
      <AnimatePresence>
        {error && (
          <motion.div 
            initial={{ opacity: 0, y: 50, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: 50, x: "-50%" }}
            className={`fixed bottom-24 left-1/2 z-50 px-8 py-5 rounded-[2rem] shadow-2xl flex flex-col md:flex-row items-center gap-6 border backdrop-blur-xl max-w-[90vw] md:max-w-2xl ${
              error.toLowerCase().includes("quota") || error.toLowerCase().includes("api key")
                ? "bg-amber-500/90 text-slate-950 border-amber-400/50"
                : "bg-red-500/90 text-white border-red-400/50"
            }`}
          >
            <div className="flex items-center gap-4 flex-1">
              <div className={`p-3 rounded-2xl ${
                error.toLowerCase().includes("quota") || error.toLowerCase().includes("api key")
                  ? "bg-slate-950/10"
                  : "bg-white/10"
              }`}>
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="font-bold text-lg leading-tight">
                  {error.toLowerCase().includes("quota") ? "Quota Limit Reached" : "Generation Error"}
                </p>
                <p className="text-sm opacity-90 font-medium leading-relaxed">{error}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 w-full md:w-auto">
              {error.toLowerCase().includes("quota") && (
                <button 
                  onClick={() => {
                    setError(null);
                    if (activeTab === "create") {
                      if (creationMethod === "prompt") {
                        handleGenerateCharacter();
                      } else if (creationMethod === "upload" && lastUploadedBase64) {
                        handleFileUpload(lastUploadedBase64);
                      }
                    } else if (activeTab === "scenes") {
                      handleGenerateScene();
                    }
                  }}
                  className="flex-1 md:flex-none px-6 py-3 bg-slate-950 text-white rounded-xl font-bold text-sm hover:bg-slate-800 transition-all flex items-center gap-2"
                >
                  <History className="w-4 h-4" />
                  Retry
                </button>
              )}
              <button 
                onClick={() => setError(null)} 
                className={`flex-1 md:flex-none px-6 py-3 rounded-xl font-bold text-sm transition-all ${
                  error.toLowerCase().includes("quota") || error.toLowerCase().includes("api key")
                    ? "bg-slate-950/50 text-slate-950 hover:bg-slate-950/70"
                    : "bg-white text-red-600 hover:bg-slate-100"
                }`}
              >
                Dismiss
              </button>
            </div>
          </motion.div>
        )}
        {successMessage && (
          <motion.div 
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 bg-emerald-500/90 backdrop-blur-md text-white px-6 py-3 rounded-xl shadow-xl flex items-center gap-3 border border-emerald-500/20"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span className="font-medium">{successMessage}</span>
          </motion.div>
        )}
        {deleteConfirmId && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-slate-950/80 backdrop-blur-sm"
          >
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-slate-900 rounded-[2rem] p-8 max-w-sm w-full shadow-2xl space-y-6 border border-slate-800 glass-card"
            >
              <div className="w-16 h-16 bg-red-500/10 rounded-2xl flex items-center justify-center mx-auto border border-red-500/20">
                <Trash2 className="w-8 h-8 text-red-500" />
              </div>
              <div className="text-center space-y-2">
                <h3 className="text-xl font-bold text-slate-100">Delete {deleteConfirmId.type}?</h3>
                <p className="text-slate-400">This action cannot be undone. Are you sure you want to remove this from your vault?</p>
              </div>
              <div className="flex gap-3">
                <button 
                  onClick={() => setDeleteConfirmId(null)}
                  className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl transition-all border border-slate-700"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => deleteConfirmId.type === 'character' ? deleteCharacter(deleteConfirmId.id) : deleteScene(deleteConfirmId.id)}
                  className="flex-1 py-3 bg-red-500 hover:bg-red-600 text-white font-bold rounded-xl transition-all shadow-lg shadow-red-900/20"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* --- Footer --- */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 border-t border-slate-800 mt-20">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2 opacity-30">
            <Sparkles className="w-4 h-4" />
            <span className="text-xs font-bold uppercase tracking-widest">GenAnime Studio</span>
          </div>
          <div className="flex items-center gap-8 text-xs font-medium text-slate-500">
            <p>Powered by Gemini 2.5 Flash</p>
            <p>© 2026 Consistency Engine</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
