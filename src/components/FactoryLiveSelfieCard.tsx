import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { compressImageFile, formatTimestamp } from '../utils/imageCompress';

interface FactoryLiveSelfieCardProps {
  auditManagerName: string;
  auditManagerEmail: string;
  auditDate: string;
  selfiePhoto: string;
  selfieCapturedAtIso: string;
  readOnly?: boolean;
  onCaptureSelfie: (dataUrl: string, capturedAtIso: string) => void;
}

/**
 * Factory Audit Manager verification selfie strictly enforces LIVE camera capture only.
 * Gallery upload is intentionally disabled to preserve audit integrity.
 */
export const FactoryLiveSelfieCard: React.FC<FactoryLiveSelfieCardProps> = ({
  auditManagerName,
  auditManagerEmail,
  auditDate,
  selfiePhoto,
  selfieCapturedAtIso,
  readOnly = false,
  onCaptureSelfie,
}) => {
  const [compressing, setCompressing] = useState(false);
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLiveCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const openWebcam = async () => {
    if (readOnly) return;
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Browser live camera API unavailable on this device. Use Direct Camera Capture below.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      setLiveCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      setCameraError(
        'Camera access denied or no webcam detected. Use Direct Mobile Camera button or allow camera permission.'
      );
    }
  };

  const snapFromWebcam = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const maxW = 480;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', 0.65);
      onCaptureSelfie(jpeg, new Date().toISOString());
    }
    stopCamera();
  };

  const handleCameraFile = async (file?: File) => {
    if (!file || readOnly) return;
    setCompressing(true);
    setCameraError('');
    try {
      const compressed = await compressImageFile(file, {
        maxWidth: 480,
        quality: 0.65,
        maxBytes: 75000,
      });
      onCaptureSelfie(compressed, new Date().toISOString());
    } catch {
      setCameraError('Could not process live camera capture.');
    } finally {
      setCompressing(false);
    }
  };

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-800">
            <ShieldCheck className="h-4 w-4" />
            Mandatory Audit Manager Live Selfie Verification
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Gallery uploads are disabled. Capture a live camera selfie to record audit participation.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
            selfiePhoto
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-amber-100 text-amber-800'
          }`}
        >
          {selfiePhoto ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Live Selfie Verified
            </>
          ) : (
            'Selfie Pending'
          )}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-sky-100 bg-white p-3 text-xs sm:grid-cols-3">
        <div>
          <span className="text-slate-500 block">Audit Manager</span>
          <span className="font-semibold text-slate-900">{auditManagerName}</span>
          {auditManagerEmail && (
            <span className="block text-[11px] text-slate-500 truncate">
              {auditManagerEmail}
            </span>
          )}
        </div>
        <div>
          <span className="text-slate-500 block">Audit Date</span>
          <span className="font-semibold text-slate-900 tabular-nums">{auditDate}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Capture Timestamp</span>
          <span className="font-semibold text-slate-900 tabular-nums">
            {selfieCapturedAtIso ? formatTimestamp(selfieCapturedAtIso) : 'Not captured yet'}
          </span>
        </div>
      </div>

      {cameraError && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {cameraError}
        </p>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {selfiePhoto ? (
          <div className="relative h-32 w-32 shrink-0 overflow-hidden rounded-xl border border-sky-300 bg-white">
            <img
              src={selfiePhoto}
              alt="Audit Manager live verification selfie"
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div className="flex h-32 w-32 shrink-0 flex-col items-center justify-center rounded-xl border border-dashed border-sky-300 bg-white p-2 text-center">
            <Camera className="h-6 w-6 text-sky-500" />
            <span className="mt-1 text-[11px] font-medium text-slate-500">
              Live selfie required
            </span>
          </div>
        )}

        {!readOnly && (
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={openWebcam}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700 transition-colors"
            >
              <Camera className="h-4 w-4" />
              {selfiePhoto ? 'Retake Live Camera Selfie' : 'Open Live Camera'}
            </button>

            <label className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border border-sky-300 bg-white px-4 text-xs font-semibold text-sky-800 hover:bg-sky-50 transition-colors">
              <RefreshCw className="h-4 w-4" />
              Device Front Camera
              <input
                type="file"
                accept="image/*"
                capture="user"
                className="hidden"
                onChange={(e) => {
                  handleCameraFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>

            {compressing && (
              <span className="self-center text-xs text-slate-500">
                Securing live selfie…
              </span>
            )}
          </div>
        )}
      </div>

      {liveCameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display text-sm font-bold text-slate-900">
                Audit Manager Live Selfie
              </h4>
              <button
                type="button"
                onClick={stopCamera}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full rounded-xl bg-slate-900 aspect-[4/3] object-cover"
            />
            <button
              type="button"
              onClick={snapFromWebcam}
              className="w-full min-h-[48px] rounded-xl bg-sky-600 text-sm font-semibold text-white hover:bg-sky-700"
            >
              Capture Live Selfie
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
