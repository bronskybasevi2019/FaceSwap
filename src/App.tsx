/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { 
  Upload, 
  Camera, 
  Video as VideoIcon, 
  Download, 
  Trash2, 
  Loader2,
  ScanFace,
  Square,
  Play,
  WebcamIcon,
  Image as ImageIcon,
  Target,
  MousePointer2,
  Focus,
  Activity
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import * as faceapi from '@vladmandic/face-api';
import { detectFaces, FaceBox } from './services/gemini';

interface TrackedFace {
  id: number;
  box: FaceBox;
  lastSeen: number;
}

type SourceType = 'image' | 'video' | 'webcam';
type TrackingMode = 'all' | 'manual';

export default function App() {
  const [sourceType, setSourceType] = useState<SourceType>('image');
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('all');
  const [image, setImage] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isModelsLoaded, setIsModelsLoaded] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [faces, setFaces] = useState<TrackedFace[]>([]);
  const [selectedFaceId, setSelectedFaceId] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedChunks, setRecordedChunks] = useState<Blob[]>([]);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const originalImageRef = useRef<HTMLImageElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const requestRef = useRef<number | null>(null);
  const isDetectingRef = useRef(false);
  const lastTrackingTimeRef = useRef(0);
  const nextFaceIdRef = useRef(1);

  // Load face-api models
  useEffect(() => {
    const loadModels = async () => {
      const MODEL_URL = 'https://raw.githubusercontent.com/vladmandic/face-api/master/model/';
      try {
        await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
        setIsModelsLoaded(true);
      } catch (err) {
        console.error("Error loading face-api models:", err);
      }
    };
    loadModels();
  }, []);

  // Handle file upload
  const onDrop = useCallback((acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (!file) return;

    const isVideo = file.type.startsWith('video/');
    const reader = new FileReader();

    reader.onload = () => {
      setSelectedFaceId(null);
      setFaces([]);
      setIsPlaying(true);
      if (isVideo) {
        setSourceType('video');
        setVideoUrl(URL.createObjectURL(file));
        setImage(null);
      } else {
        setSourceType('image');
        setImage(reader.result as string);
        setVideoUrl(null);
      }
    };

    if (isVideo) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsDataURL(file);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/*': ['.jpeg', '.jpg', '.png', '.webp'], 'video/*': ['.mp4', '.webm', '.ogg'] },
    multiple: false
  } as any);

  const startWebcam = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setSourceType('webcam');
        setSelectedFaceId(null);
        setImage(null);
        setVideoUrl(null);
        setFaces([]);
        setIsPlaying(true);
      }
    } catch (err) {
      console.error("Error accessing webcam:", err);
      alert("No se pudo acceder a la cámara.");
    }
  };

  useEffect(() => {
    if (videoRef.current && (videoUrl || sourceType === 'webcam')) {
      if (isPlaying) {
        videoRef.current.play().catch(err => console.log("Autoplay prevented", err));
      } else {
        videoRef.current.pause();
      }
    }
  }, [videoUrl, sourceType, isPlaying]);

  const stopWebcam = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(track => track.stop());
      videoRef.current.srcObject = null;
    }
  };

  const handleInitialDetection = async () => {
    if (!canvasRef.current || isDetectingRef.current) return;
    
    // Pause video for selection
    setIsPlaying(false);
    setIsDetecting(true);
    isDetectingRef.current = true;
    try {
      const frameData = canvasRef.current.toDataURL('image/jpeg', 0.8);
      const detectedBoxes = await detectFaces(frameData, "image/jpeg");
      
      if (detectedBoxes.length > 0) {
        const newFaces: TrackedFace[] = detectedBoxes.map((box) => ({
          id: nextFaceIdRef.current++,
          box,
          lastSeen: Date.now()
        }));
        setFaces(newFaces);
      }
    } catch (error) {
      console.error("Detection failed", error);
    } finally {
      setIsDetecting(false);
      isDetectingRef.current = false;
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current || faces.length === 0) return;
    
    const rect = canvasRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 1000;
    const y = ((e.clientY - rect.top) / rect.height) * 1000;

    // Find if clicked inside any face box
    const clickedFace = faces.find(face => 
      x >= face.box.xmin && x <= face.box.xmax && 
      y >= face.box.ymin && y <= face.box.ymax
    );

    if (clickedFace) {
      setSelectedFaceId(clickedFace.id);
      setTrackingMode('manual');
    } else {
      setSelectedFaceId(null);
      setTrackingMode('all');
    }
  };

  const matchAndTrack = (currentFaces: TrackedFace[], detections: faceapi.FaceDetection[], canvas: HTMLCanvasElement) => {
    const now = Date.now();
    const updatedFaces: TrackedFace[] = [];
    const usedDetections = new Set<number>();

    // Priority: Track existing faces
    currentFaces.forEach(face => {
      let bestDist = Infinity;
      let bestIdx = -1;

      detections.forEach((det, detIdx) => {
        if (usedDetections.has(detIdx)) return;

        const faceX = (face.box.xmin + face.box.xmax) / 2;
        const faceY = (face.box.ymin + face.box.ymax) / 2;
        const detX = ((det.box.x + det.box.width / 2) / canvas.width) * 1000;
        const detY = ((det.box.y + det.box.height / 2) / canvas.height) * 1000;

        const dist = Math.sqrt(Math.pow(faceX - detX, 2) + Math.pow(faceY - detY, 2));

        if (dist < bestDist && dist < 150) { // Threshold for tracking
          bestDist = dist;
          bestIdx = detIdx;
        }
      });

      if (bestIdx !== -1) {
        usedDetections.add(bestIdx);
        const det = detections[bestIdx];
        const alpha = 0.4; // Smoothing
        const newBox = {
          ymin: (det.box.y / canvas.height) * 1000,
          xmin: (det.box.x / canvas.width) * 1000,
          ymax: ((det.box.y + det.box.height) / canvas.height) * 1000,
          xmax: ((det.box.x + det.box.width) / canvas.width) * 1000,
        };

        updatedFaces.push({
          id: face.id,
          box: {
            ymin: face.box.ymin * (1 - alpha) + newBox.ymin * alpha,
            xmin: face.box.xmin * (1 - alpha) + newBox.xmin * alpha,
            ymax: face.box.ymax * (1 - alpha) + newBox.ymax * alpha,
            xmax: face.box.xmax * (1 - alpha) + newBox.xmax * alpha,
          },
          lastSeen: now
        });
      } else if (now - face.lastSeen < 1000) {
        // Keep for a short while if lost
        updatedFaces.push(face);
      }
    });

    // Add new faces if in 'all' mode
    if (trackingMode === 'all') {
      detections.forEach((det, idx) => {
        if (!usedDetections.has(idx)) {
          updatedFaces.push({
            id: nextFaceIdRef.current++,
            box: {
              ymin: (det.box.y / canvas.height) * 1000,
              xmin: (det.box.x / canvas.width) * 1000,
              ymax: ((det.box.y + det.box.height) / canvas.height) * 1000,
              xmax: ((det.box.x + det.box.width) / canvas.width) * 1000,
            },
            lastSeen: now
          });
        }
      });
    }

    return updatedFaces;
  };

  const render = useCallback(async () => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    let source: HTMLImageElement | HTMLVideoElement | null = null;
    if (sourceType === 'image' && originalImageRef.current) {
      source = originalImageRef.current;
    } else if ((sourceType === 'video' || sourceType === 'webcam') && videoRef.current) {
      source = videoRef.current;
    }

    if (!source) return;

    // Adjust canvas size
    if (source instanceof HTMLVideoElement) {
      if (source.videoWidth && (canvas.width !== source.videoWidth || canvas.height !== source.videoHeight)) {
        const maxWidth = 800;
        const scale = Math.min(1, maxWidth / source.videoWidth);
        canvas.width = source.videoWidth * scale;
        canvas.height = source.videoHeight * scale;
      }
    } else if (source instanceof HTMLImageElement) {
      if (source.width && (canvas.width !== source.width || canvas.height !== source.height)) {
        const maxWidth = 800;
        const scale = Math.min(1, maxWidth / source.width);
        canvas.width = source.width * scale;
        canvas.height = source.height * scale;
      }
    }

    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

    // Real-time tracking (only if playing)
    const now = Date.now();
    if (isModelsLoaded && sourceType !== 'image' && isPlaying && !isDetectingRef.current && now - lastTrackingTimeRef.current > 80) {
      isDetectingRef.current = true;
      lastTrackingTimeRef.current = now;
      
      try {
        const detections = await faceapi.detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions());
        const updated = matchAndTrack(faces, detections, canvas);
        setFaces(updated);
      } catch (err) {
        console.error("Tracking error:", err);
      } finally {
        isDetectingRef.current = false;
      }
    }

    // Draw Tracking UI
    faces.forEach(face => {
      const isSelected = selectedFaceId === face.id;
      if (trackingMode === 'manual' && !isSelected) return;

      const tx = (face.box.xmin / 1000) * canvas.width;
      const ty = (face.box.ymin / 1000) * canvas.height;
      const tw = ((face.box.xmax - face.box.xmin) / 1000) * canvas.width;
      const th = ((face.box.ymax - face.box.ymin) / 1000) * canvas.height;

      // Box
      ctx.strokeStyle = isSelected ? '#10b981' : 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = isSelected ? 4 : 2;
      ctx.strokeRect(tx, ty, tw, th);

      // Corners for selected
      if (isSelected) {
        ctx.fillStyle = '#10b981';
        const cs = 10;
        ctx.fillRect(tx - 2, ty - 2, cs, 4); ctx.fillRect(tx - 2, ty - 2, 4, cs); // Top-left
        ctx.fillRect(tx + tw - cs + 2, ty - 2, cs, 4); ctx.fillRect(tx + tw - 2, ty - 2, 4, cs); // Top-right
        ctx.fillRect(tx - 2, ty + th - 2, cs, 4); ctx.fillRect(tx - 2, ty + th - cs + 2, 4, cs); // Bottom-left
        ctx.fillRect(tx + tw - cs + 2, ty + th - 2, cs, 4); ctx.fillRect(tx + tw - 2, ty + th - cs + 2, 4, cs); // Bottom-right
        
        // Label
        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.fillStyle = '#10b981';
        ctx.fillText('TARGET LOCKED', tx, ty - 10);
      }
    });

    requestRef.current = requestAnimationFrame(render);
  }, [sourceType, faces, selectedFaceId, trackingMode, isModelsLoaded, isPlaying]);

  useEffect(() => {
    if (sourceType === 'image') {
      if (image) {
        const img = new Image();
        img.src = image;
        img.onload = () => {
          originalImageRef.current = img;
          render();
        };
      }
    } else {
      render();
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [image, sourceType, render]);

  const captureFrame = () => {
    if (!canvasRef.current) return;
    const link = document.createElement('a');
    link.download = `facetrack-frame-${Date.now()}.png`;
    link.href = canvasRef.current.toDataURL();
    link.click();
  };

  const startRecording = () => {
    if (!canvasRef.current) return;
    const stream = canvasRef.current.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) setRecordedChunks(prev => [...prev, e.data]);
    };
    recorder.onstop = () => setIsRecording(false);
    mediaRecorderRef.current = recorder;
    setRecordedChunks([]);
    recorder.start();
    setIsRecording(true);
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) mediaRecorderRef.current.stop();
  };

  const downloadVideo = () => {
    if (recordedChunks.length === 0) return;
    const blob = new Blob(recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `facetrack-video-${Date.now()}.webm`;
    link.click();
    URL.revokeObjectURL(url);
    setRecordedChunks([]);
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white font-sans selection:bg-emerald-500/30">
      <header className="border-b border-white/10 bg-black/50 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-emerald-500 rounded-lg flex items-center justify-center">
              <Target className="text-black w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight">FaceTracker <span className="text-emerald-500 text-xs font-mono border border-emerald-500/30 px-1.5 py-0.5 rounded ml-1">PRO</span></h1>
          </div>
          
          {(image || videoUrl || sourceType === 'webcam') && (
            <button 
              onClick={() => { 
                setImage(null); 
                setVideoUrl(null); 
                stopWebcam();
                setSourceType('image');
                setFaces([]); 
                setSelectedFaceId(null);
              }}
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
          
          <div className="lg:col-span-4 space-y-8">
            <section className="space-y-4">
              <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">1. Entrada de Video</h2>
              
              <div className="grid grid-cols-2 gap-3">
                <button 
                  onClick={() => { stopWebcam(); setSourceType('image'); }}
                  className={`py-3 rounded-xl border flex flex-col items-center gap-2 transition-all ${sourceType === 'image' || sourceType === 'video' ? 'bg-white/10 border-white/20' : 'bg-transparent border-white/5 opacity-50 hover:opacity-100'}`}
                >
                  <ImageIcon size={20} />
                  <span className="text-xs font-medium">Archivo</span>
                </button>
                <button 
                  onClick={startWebcam}
                  className={`py-3 rounded-xl border flex flex-col items-center gap-2 transition-all ${sourceType === 'webcam' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-transparent border-white/5 opacity-50 hover:opacity-100'}`}
                >
                  <WebcamIcon size={20} />
                  <span className="text-xs font-medium">Webcam</span>
                </button>
              </div>

              {sourceType !== 'webcam' && !image && !videoUrl && (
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
                    <p className="font-medium">Sube foto o video</p>
                    <p className="text-sm text-white/40 mt-1">Arrastra o haz clic</p>
                  </div>
                </div>
              )}
            </section>

            <AnimatePresence>
              {(image || videoUrl || sourceType === 'webcam') && (
                <motion.section 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-4"
                >
                  <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">2. Modo de Tracking</h2>
                  
                  <div className="grid grid-cols-1 gap-3">
                    <button
                      onClick={handleInitialDetection}
                      disabled={isDetecting}
                      className="w-full py-4 bg-white text-black rounded-xl font-semibold flex items-center justify-center gap-3 hover:bg-emerald-400 transition-all disabled:opacity-50"
                    >
                      {isDetecting ? <Loader2 className="animate-spin" /> : <ScanFace size={20} />}
                      Pausar y Escanear
                    </button>

                    <div className="grid grid-cols-2 gap-3 mt-2">
                      <button
                        onClick={() => { setTrackingMode('all'); setSelectedFaceId(null); }}
                        className={`py-3 rounded-xl border flex items-center justify-center gap-2 transition-all ${trackingMode === 'all' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-white/5 border-white/10 text-white/60'}`}
                      >
                        <Focus size={18} />
                        Seguir Todos
                      </button>
                      <button
                        disabled={faces.length === 0}
                        onClick={() => setTrackingMode('manual')}
                        className={`py-3 rounded-xl border flex items-center justify-center gap-2 transition-all disabled:opacity-30 ${trackingMode === 'manual' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-white/5 border-white/10 text-white/60'}`}
                      >
                        <MousePointer2 size={18} />
                        Manual
                      </button>
                    </div>

                    <button
                      onClick={() => setIsPlaying(!isPlaying)}
                      className={`w-full py-3 mt-2 rounded-xl border flex items-center justify-center gap-2 transition-all ${!isPlaying ? 'bg-emerald-500 text-black border-emerald-500' : 'bg-white/5 border-white/10 text-white/60'}`}
                    >
                      {isPlaying ? (
                        <>
                          <Square size={18} />
                          Pausar Video
                        </>
                      ) : (
                        <>
                          <Play size={18} />
                          Continuar Video
                        </>
                      )}
                    </button>
                  </div>

                  {trackingMode === 'manual' && !selectedFaceId && !isPlaying && (
                    <p className="text-xs text-emerald-500/80 font-medium animate-pulse">
                      Video pausado. Haz clic en un rostro para fijar el objetivo.
                    </p>
                  )}
                </motion.section>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {faces.length > 0 && (
                <motion.section 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-4"
                >
                  <h2 className="text-sm font-mono uppercase tracking-widest text-white/40">3. Captura</h2>
                  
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
                        <VideoIcon size={18} />
                        Grabar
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
                      Descargar Tracking
                    </button>
                  )}
                </motion.section>
              )}
            </AnimatePresence>
          </div>

          <div className="lg:col-span-8">
            <div className="relative aspect-video bg-white/5 rounded-3xl border border-white/10 overflow-hidden flex items-center justify-center group">
              <video 
                ref={videoRef} 
                src={videoUrl || undefined} 
                autoPlay 
                loop 
                muted 
                playsInline
                className="hidden"
              />

              {!(image || videoUrl || sourceType === 'webcam') ? (
                <div className="text-center space-y-4 opacity-20 group-hover:opacity-40 transition-opacity">
                  <Target size={64} className="mx-auto" />
                  <p className="text-lg font-medium">Sube un archivo o usa la webcam</p>
                </div>
              ) : (
                <div className="relative max-w-full max-h-full p-4">
                  <canvas 
                    ref={canvasRef} 
                    onClick={handleCanvasClick}
                    className={`max-w-full max-h-[70vh] rounded-xl shadow-2xl shadow-black/50 ${trackingMode === 'manual' ? 'cursor-crosshair' : 'cursor-default'}`}
                  />
                  
                  {isDetecting && (
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center rounded-xl">
                      <div className="flex flex-col items-center gap-4">
                        <Loader2 className="animate-spin text-emerald-500" size={48} />
                        <p className="font-mono text-sm uppercase tracking-widest text-emerald-500">Localizando Objetivos...</p>
                      </div>
                    </div>
                  )}

                  {isRecording && (
                    <div className="absolute top-8 right-8 flex items-center gap-2 bg-red-500 px-3 py-1.5 rounded-full font-bold text-xs uppercase tracking-widest shadow-lg animate-pulse">
                      <div className="w-2 h-2 bg-white rounded-full" />
                      REC
                    </div>
                  )}

                  {selectedFaceId && (
                    <div className="absolute bottom-8 left-8 bg-emerald-500/90 text-black px-4 py-2 rounded-lg font-bold text-xs uppercase tracking-widest shadow-lg flex items-center gap-2">
                      <Activity size={14} />
                      Target Locked: ID-{selectedFaceId}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 bg-white/5 border border-white/10 rounded-2xl">
                <h3 className="text-xs font-mono uppercase tracking-widest text-white/40 mb-2">Estado del Sistema</h3>
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-2 rounded-full ${isModelsLoaded ? 'bg-emerald-500' : 'bg-red-500'}`} />
                  <span className="text-sm font-medium">{isModelsLoaded ? 'Modelos de IA Listos' : 'Cargando Modelos...'}</span>
                </div>
              </div>
              <div className="p-4 bg-white/5 border border-white/10 rounded-2xl">
                <h3 className="text-xs font-mono uppercase tracking-widest text-white/40 mb-2">Objetivos Activos</h3>
                <div className="flex items-center gap-3">
                  <span className="text-2xl font-bold text-emerald-500">{faces.length}</span>
                  <span className="text-sm text-white/60">Rostros en escena</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-white/10 py-12 mt-12 bg-black/30">
        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-white/40 text-sm">
            &copy; 2026 FaceTracker Pro. Sistema de Seguimiento Inteligente.
          </div>
          <div className="flex items-center gap-8">
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">Documentación</a>
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">API</a>
            <a href="#" className="text-white/40 hover:text-white transition-colors text-sm">Soporte</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
