import React, { useState } from 'react';
import { Camera, Image as ImageIcon, Plus, Trash2 } from 'lucide-react';
import { PhotoEvidence } from '../types/audit';
import { compressImageFile } from '../utils/imageCompress';

interface MultiPhotoEvidenceEditorProps {
  evidences: PhotoEvidence[];
  readOnly?: boolean;
  maxPhotos?: number;
  labelPrefix?: string;
  compressionOptions?: {
    maxWidth?: number;
    quality?: number;
    maxBytes?: number;
  };
  onChange: (nextEvidences: PhotoEvidence[]) => void;
}

export const MultiPhotoEvidenceEditor: React.FC<MultiPhotoEvidenceEditorProps> = ({
  evidences,
  readOnly = false,
  maxPhotos = 5,
  labelPrefix = 'Photo',
  compressionOptions,
  onChange,
}) => {
  const [compressing, setCompressing] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || readOnly) return;
    setUploadError('');

    const remainingSlots = Math.max(0, maxPhotos - evidences.length);
    if (remainingSlots === 0) {
      setUploadError(`Maximum ${maxPhotos} photos allowed per item.`);
      return;
    }

    const files = Array.from(fileList).slice(0, remainingSlots);
    setCompressing(true);

    try {
      const added: PhotoEvidence[] = [];
      for (let i = 0; i < files.length; i++) {
        const compressed = await compressImageFile(files[i], {
          maxWidth: compressionOptions?.maxWidth ?? 360,
          quality: compressionOptions?.quality ?? 0.55,
          maxBytes: compressionOptions?.maxBytes ?? 22000,
        });
        added.push({
          id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}`,
          photoUrl: compressed,
          remark: '',
        });
      }
      onChange([...evidences, ...added]);
    } catch (err) {
      console.error('Failed to compress photo:', err);
      setUploadError('Could not process one or more selected images.');
    } finally {
      setCompressing(false);
    }
  };

  const handleRemarkChange = (id: string, remark: string) => {
    if (readOnly) return;
    onChange(
      evidences.map((ev) => (ev.id === id ? { ...ev, remark } : ev))
    );
  };

  const handleRemove = (id: string) => {
    if (readOnly) return;
    onChange(evidences.filter((ev) => ev.id !== id));
  };

  const canAddMore = !readOnly && evidences.length < maxPhotos;

  return (
    <div className="space-y-2.5 pt-1">
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors ${
              canAddMore
                ? 'cursor-pointer hover:bg-slate-50'
                : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            Camera
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={!canAddMore || compressing}
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          <label
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors ${
              canAddMore
                ? 'cursor-pointer hover:bg-slate-50'
                : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Gallery
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={!canAddMore || compressing}
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          <label
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-800 transition-colors ${
              canAddMore
                ? 'cursor-pointer hover:bg-sky-100'
                : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            Add more images ({evidences.length}/{maxPhotos})
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={!canAddMore || compressing}
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          {compressing && (
            <span className="text-xs text-slate-500">Compressing…</span>
          )}
        </div>
      )}

      {uploadError && (
        <p className="text-xs font-medium text-red-700">{uploadError}</p>
      )}

      {evidences.length > 0 && (
        <div className="space-y-2">
          {evidences.map((ev, idx) => (
            <div
              key={ev.id}
              className="flex flex-col gap-2.5 rounded-xl border border-red-200 bg-white p-2.5 sm:flex-row sm:items-start"
            >
              <img
                src={ev.photoUrl}
                alt={`${labelPrefix} #${idx + 1}`}
                className="h-20 w-20 shrink-0 rounded-lg object-cover border border-slate-200 bg-slate-50"
              />
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {labelPrefix} #{idx + 1}
                  </span>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => handleRemove(ev.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={ev.remark}
                  onChange={(e) => handleRemarkChange(ev.id, e.target.value)}
                  placeholder={`Remark for ${labelPrefix} #${idx + 1}…`}
                  maxLength={200}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
