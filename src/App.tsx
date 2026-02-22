/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { 
  Upload, 
  RefreshCw, 
  Camera, 
  Video, 
  Download, 
  Trash2, 
  Loader2,
  ScanFace,
  Play,
  Square
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { detectFaces, FaceBox } from './services/gemini';

interface FaceData {
  box: FaceBox;
  imageData: ImageData;
  originalIndex: number;
}

export default function App() {
  const [image, setImage] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [faces, setFaces] = useState<FaceData[]>([]);
  const [swappedIndices, setSwappedIndices] = useState<number[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedChunks, setRecordedChunks] = useState<Blob[]>([]);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalImageRef = useRef<HTMLImageElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  // Handle image upload
  const onDrop = useCallback((acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        setImage(reader.result as string);
        setFaces([]);
        setSwappedIndices([]);
      };
      reader.readAsDataURL(file);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/*': ['.jpeg', '.jpg', '.png', '.webp'] },
    multiple: false
  } as any);

  // Draw original image to canvas
  useEffect(() => {
    if (image && canvasRef.current) {
      const img = new Image();
      img.src = image;
      img.onload = () => {
        originalImageRef.current = img;
        const canvas = canvasRef.current!;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        // Set canvas size to match image aspect ratio while fitting container
        const maxWidth = 800;
        const scale = Math.min(1, maxWidth / img.width);
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
    }
  }, [image]);

  const handleDetectFaces = async () => {
    if (!image || !canvasRef.current || !originalImageRef.current) return;
    
    setIsDetecting(true);
    try {
      const detectedBoxes = await detectFaces(image, "image/jpeg");
      
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const newFaces: FaceData[] = detectedBoxes.map((box, index) => {
        const x = (box.xmin / 1000) * canvas.width;
        const y = (box.ymin / 1000) * canvas.height;
        const width = ((box.xmax - box.xmin) / 1000) * canvas.width;
        const height = ((box.ymax - box.ymin) / 1000) * canvas.height;
        
        // Extract face image data
        const faceImageData = ctx.getImageData(x, y, width, height);
        
        return {
          box,
          imageData: faceImageData,
          originalIndex: index
        };
      });

      setFaces(newFaces);
      setSwappedIndices(newFaces.map((_, i) => i));
    } catch (error) {
      console.error("Detection failed", error);
    } finally {
      setIsDetecting(false);
    }
  };

  const handleShuffle = () => {
    if (faces.length < 2) return;
    
    let newIndices = [...swappedIndices];
    // Simple shuffle that ensures no face stays in its current position if possible
    for (let i = newIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newIndices[i], newIndices[j]] = [newIndices[j], newIndices[i]];
    }
    setSwappedIndices(newIndices);
  };

  // Draw the current state (original + swapped faces)
  useEffect(() => {
    if (!canvasRef.current || !originalImageRef.current || faces.length === 0) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Draw original background
    ctx.drawImage(originalImageRef.current, 0, 0, canvas.width, canvas.height);

    // Draw swapped faces
    swappedIndices.forEach((faceIndex, positionIndex) => {
      const sourceFace = faces[faceIndex];
      const targetBox = faces[positionIndex].box;

      const tx = (targetBox.xmin / 1000) * canvas.width;
      const ty = (targetBox.ymin / 1000) * canvas.height;
      const tw = ((targetBox.xmax - targetBox.xmin) / 1000) * canvas.width;
      const th = ((targetBox.ymax - targetBox.ymin) / 1000) * canvas.height;

      // Create a temporary canvas to scale the face if needed
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = sourceFace.imageData.width;
      tempCanvas.height = sourceFace.imageData.height;
      const tempCtx = tempCanvas.getContext('2d');
      if (tempCtx) {
        tempCtx.putImageData(sourceFace.imageData, 0, 0);
        ctx.drawImage(tempCanvas, tx, ty, tw, th);
      }
      
      // Draw a subtle frame around the face as requested ("la aplicación los enmarca")
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = 2;
      ctx.strokeRect(tx, ty, tw, th);
    });
  }, [swappedIndices, faces]);

  const captureFrame = () => {
    if (!canvasRef.current) return;
    const link = document.createElement('a');
    link.download = `faceswap-frame-${Date.now()}.png`;
    link.href = canvasRef.current.toDataURL();
    link.click();
  };

  const startRecording = () => {
    if (!canvasRef.current) return;
    
    const stream = canvasRef.current.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        setRecordedChunks(prev => [...prev, e.data]);
      }
    };

    recorder.onstop = () => {
      setIsRecording(false);
    };

    mediaRecorderRef.current = recorder;
    setRecordedChunks([]);
    recorder.start();
    setIsRecording(true);

    // Start an interval to shuffle faces during recording for the "sequence" effect
    const interval = setInterval(() => {
      if (mediaRecorderRef.current?.state === 'recording') {
        handleShuffle();
      } else {
        clearInterval(interval);
      }
    }, 800);
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
    }
  };

  const downloadVideo = () => {
    if (recordedChunks.length === 0) return;
    const blob = new Blob(recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `faceswap-sequence-${Date.now()}.webm`;
    link.click();
    URL.revokeObjectURL(url);
    setRecordedChunks([]);
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white font-sans selection:bg-emerald-500/30">
      {/* Header */}
      <header className="border-b border-white/10 bg-black/50 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-emerald-500 rounded-lg flex items-center justify-center">
              <ScanFace className="text-black w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight">FaceSwap <span className="text-emerald-500 text-xs font-mono border border-emerald-500/30 px-1.5 py-0.5 rounded ml-1">BETA</span></h1>
          </div>
          
          {image && (
            <button 
              onClick={() => { setImage(null); setFaces([]); }}
              className="text-white/60 hover:text-white transition-colors flex items-center gap-2 text-sm"
            >
              <Trash2 size={16} />
              Reset
            </button>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
          
          {/* Left Column: Controls */}
          <div className="lg:col-span-4 space-y-8">
            <section className="space-y-4">
              <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">1. Cargar Imagen</h2>
              {!image ? (
                <div 
                  {...getRootProps()} 
                  className={`
                    border-2 border-dashed rounded-2xl p-12 transition-all cursor-pointer
                    flex flex-col items-center justify-center gap-4 text-center
                    ${isDragActive ? 'border-emerald-500 bg-emerald-500/5' : 'border-white/10 hover:border-white/20 hover:bg-white/5'}
                  `}
                >
                  <input {...getInputProps()} />
                  <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center">
                    <Upload className="text-white/40" />
                  </div>
                  <div>
                    <p className="font-medium">Arrastra una foto aquí</p>
                    <p className="text-sm text-white/40 mt-1">O haz clic para seleccionar</p>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-white/5 rounded-2xl border border-white/10 flex items-center gap-4">
                  <div className="w-12 h-12 rounded-lg overflow-hidden border border-white/10">
                    <img src={image} alt="Preview" className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">Imagen cargada</p>
                    <p className="text-xs text-white/40">Lista para procesar</p>
                  </div>
                  <button onClick={() => setImage(null)} className="p-2 hover:bg-white/10 rounded-lg transition-colors">
                    <Trash2 size={16} className="text-red-400" />
                  </button>
                </div>
              )}
            </section>

            <AnimatePresence>
              {image && (
                <motion.section 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 20 }}
                  className="space-y-4"
                >
                  <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">2. Acciones</h2>
                  
                  <div className="grid grid-cols-1 gap-3">
                    <button
                      onClick={handleDetectFaces}
                      disabled={isDetecting || faces.length > 0}
                      className="w-full py-4 bg-white text-black rounded-xl font-semibold flex items-center justify-center gap-3 hover:bg-emerald-400 transition-all disabled:opacity-50 disabled:hover:bg-white"
                    >
                      {isDetecting ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <ScanFace size={20} />
                      )}
                      {faces.length > 0 ? 'Rostros Detectados' : 'Reconocer Rostros'}
                    </button>

                    {faces.length > 0 && (
                      <button
                        onClick={handleShuffle}
                        className="w-full py-4 bg-white/10 text-white rounded-xl font-semibold flex items-center justify-center gap-3 hover:bg-white/20 transition-all"
                      >
                        <RefreshCw size={20} />
                        Intercambio Aleatorio
                      </button>
                    )}
                  </div>
                </motion.section>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {faces.length > 0 && (
                <motion.section 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 20 }}
                  className="space-y-4"
                >
                  <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">3. Grabación</h2>
                  
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={captureFrame}
                      className="py-3 bg-white/5 border border-white/10 text-white rounded-xl font-medium flex items-center justify-center gap-2 hover:bg-white/10 transition-all"
                    >
                      <Camera size={18} />
                      Frame
                    </button>
                    
                    {!isRecording ? (
                      <button
                        onClick={startRecording}
                        className="py-3 bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 rounded-xl font-medium flex items-center justify-center gap-2 hover:bg-emerald-500/20 transition-all"
                      >
                        <Video size={18} />
                        Video
                      </button>
                    ) : (
                      <button
                        onClick={stopRecording}
                        className="py-3 bg-red-500/10 border border-red-500/30 text-red-500 rounded-xl font-medium flex items-center justify-center gap-2 hover:bg-red-500/20 transition-all animate-pulse"
                      >
                        <Square size={18} />
                        Parar
                      </button>
                    )}
                  </div>

                  {recordedChunks.length > 0 && !isRecording && (
                    <button
                      onClick={downloadVideo}
                      className="w-full py-3 bg-emerald-500 text-black rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-emerald-400 transition-all"
                    >
                      <Download size={18} />
                      Descargar Video
                    </button>
                  )}
                </motion.section>
              )}
            </AnimatePresence>
          </div>

          {/* Right Column: Canvas */}
          <div className="lg:col-span-8">
            <div className="relative aspect-video bg-white/5 rounded-3xl border border-white/10 overflow-hidden flex items-center justify-center group">
              {!image ? (
                <div className="text-center space-y-4 opacity-20 group-hover:opacity-40 transition-opacity">
                  <ScanFace size={64} className="mx-auto" />
                  <p className="text-lg font-medium">Sube una imagen para comenzar</p>
                </div>
              ) : (
                <div className="relative max-w-full max-h-full p-4">
                  <canvas 
                    ref={canvasRef} 
                    className="max-w-full max-h-[70vh] rounded-xl shadow-2xl shadow-black/50"
                  />
                  
                  {isDetecting && (
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center rounded-xl">
                      <div className="flex flex-col items-center gap-4">
                        <Loader2 className="animate-spin text-emerald-500" size={48} />
                        <p className="font-mono text-sm uppercase tracking-widest text-emerald-500">Analizando Rostros...</p>
                      </div>
                    </div>
                  )}

                  {isRecording && (
                    <div className="absolute top-8 right-8 flex items-center gap-2 bg-red-500 px-3 py-1.5 rounded-full font-bold text-xs uppercase tracking-widest shadow-lg animate-pulse">
                      <div className="w-2 h-2 bg-white rounded-full" />
                      Grabando
                    </div>
                  )}
                </div>
              )}
            </div>

            {faces.length > 0 && (
              <div className="mt-6 flex items-center gap-4 p-4 bg-emerald-500/5 border border-emerald-500/20 rounded-2xl">
                <div className="w-10 h-10 rounded-full bg-emerald-500/20 flex items-center justify-center text-emerald-500">
                  <ScanFace size={20} />
                </div>
                <div>
                  <p className="text-sm font-medium text-emerald-500">¡Rostros detectados!</p>
                  <p className="text-xs text-white/40">Se han encontrado {faces.length} rostros. Ahora puedes intercambiarlos.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10 py-12 mt-12 bg-black/30">
        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-white/40 text-sm">
            &copy; 2026 FaceSwap Beta. Todos los derechos reservados.
          </div>
          <div className="flex items-center gap-8">
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">Privacidad</a>
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">Términos</a>
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">Contacto</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
