import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, Image as ImageIcon, RefreshCw, X } from 'lucide-react';
import { BatchType } from '../types/audit';
import { compressImageFile, formatReadableDate, formatTimestamp } from '../utils/imageCompress';

interface SelfieVerificationCardProps {
  supervisorName: string;
  outletName: string;
  inspectionDate: string;
  batchType: BatchType;
  selfiePhoto: string;
  selfieCapturedAt: string;
  supervisorApproved: boolean;
  readOnly?: boolean;
  onCaptureSelfie: (dataUrl: string, capturedAtIso: string) => void;
  onToggleApproval: (approved: boolean) => void;
}

export const SelfieVerificationCard: React.FC<SelfieVerificationCardProps> = ({
  supervisorName,
  outletName,
  inspectionDate,
  batchType,
  selfiePhoto,
  selfieCapturedAt,
  supervisorApproved,
  readOnly = false,
  onCaptureSelfie,
  onToggleApproval,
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

  const openWebcam = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live browser camera unavailable. Use Capture Selfie or Upload Photo below.');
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
      setCameraError('Camera permission denied or unavailable. You can use Gallery Upload.');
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

  const handleFile = async (file?: File) => {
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
      setCameraError('Failed to process selfie image.');
    } finally {
      setCompressing(false);
    }
  };

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-4">
      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <span className="text-slate-500 block">Supervisor</span>
          <span className="font-semibold text-slate-900">{supervisorName}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Outlet</span>
          <span className="font-semibold text-slate-900">{outletName}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Inspection Date</span>
          <span className="font-semibold text-slate-900 tabular-nums">
            {formatReadableDate(inspectionDate)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Batch Session</span>
          <span className="font-semibold text-slate-900">
            {batchType === 'morning' ? 'Morning Opening' : 'Evening Closing'}
          </span>
        </div>
      </div>

      {selfieCapturedAt && (
        <p className="text-xs text-slate-600 tabular-nums">
          Selfie Timestamp: <strong className="text-slate-900">{formatTimestamp(selfieCapturedAt)}</strong>
        </p>
      )}

      {cameraError && (
        <p className="text-xs font-medium text-red-600">{cameraError}</p>
      )}

      {/* Selfie Capture / Preview */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {selfiePhoto ? (
          <div className="relative w-32 h-32 shrink-0 overflow-hidden rounded-xl border border-sky-300 bg-white">
            <img
              src={selfiePhoto}
              alt="Supervisor verification selfie"
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div className="flex w-32 h-32 shrink-0 flex-col items-center justify-center rounded-xl border border-dashed border-sky-300 bg-white text-center p-2">
            <Camera className="h-6 w-6 text-sky-500" />
            <span className="mt-1 text-[11px] font-medium text-slate-500">
              No selfie yet
            </span>
          </div>
        )}

        {!readOnly && (
          <div className="flex flex-wrap gap-2.5">
            <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700 transition-colors">
              <Camera className="h-4 w-4" />
              {selfiePhoto ? 'Retake Selfie' : 'Capture Selfie'}
              <input
                type="file"
                accept="image/*"
                capture="user"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>

            <button
              type="button"
              onClick={openWebcam}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-sky-200 bg-white px-4 text-xs font-semibold text-sky-700 hover:bg-sky-50 transition-colors"
            >
              <RefreshCw className="h-4 w-4" />
              Live Camera
            </button>

            <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors">
              <ImageIcon className="h-4 w-4" />
              Gallery Upload
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>

            {compressing && (
              <span className="self-center text-xs text-slate-500">
                Processing selfie…
              </span>
            )}
          </div>
        )}
      </div>

      {/* Live Webcam Modal */}
      {liveCameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display text-sm font-bold text-slate-900">
                Supervisor Live Selfie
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
              Take Photo
            </button>
          </div>
        </div>
      )}

      {/* Mandatory Final Supervisor Approval Checkbox (disabled until selfie captured) */}
      <label
        className={`flex min-h-[52px] items-center gap-3 rounded-xl border p-3.5 transition-colors ${
          !selfiePhoto
            ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
            : supervisorApproved
            ? 'border-emerald-500 bg-emerald-50 text-emerald-950 cursor-pointer'
            : 'border-sky-300 bg-white text-slate-900 cursor-pointer hover:border-sky-500'
        }`}
      >
        <input
          type="checkbox"
          disabled={!selfiePhoto || readOnly}
          checked={supervisorApproved}
          onChange={(e) => onToggleApproval(e.target.checked)}
          className="h-5 w-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
        />
        <div className="flex-1 text-xs sm:text-sm font-semibold">
          Final Supervisor Approval
          <span className="block text-xs font-normal text-slate-500">
            {selfiePhoto
              ? 'I confirm all checklist, equipment, and container checks are accurately recorded.'
              : 'Capture your selfie photo first to unlock final approval.'}
          </span>
        </div>
        {supervisorApproved && (
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
        )}
      </label>
    </div>
  );
};
