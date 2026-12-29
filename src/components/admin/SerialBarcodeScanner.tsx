"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ImageUp, SwitchCamera, X } from "lucide-react";

const BARCODE_FORMATS = [
  "code_128",
  "code_39",
  "code_93",
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "itf",
  "codabar",
  "qr_code",
  "data_matrix",
  "pdf417",
];

type NativeBarcodeDetector = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string; format?: string }>>;
};

function getNativeDetector(): NativeBarcodeDetector | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeBarcodeDetector })
    .BarcodeDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ formats: BARCODE_FORMATS });
  } catch {
    try {
      return new Ctor();
    } catch {
      return null;
    }
  }
}

export async function decodeBarcodesFromFile(file: File): Promise<string[]> {
  const found = new Set<string>();

  // 1. Try native BarcodeDetector first (can find multiple barcodes on one sticker)
  const detector = getNativeDetector();
  if (detector && typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const results = await detector.detect(bitmap);
        for (const item of results) {
          const val = (item.rawValue || "").trim();
          if (val) found.add(val);
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to ZXing
    }
  }

  // 2. Try ZXing BrowserMultiFormatReader with TRY_HARDER as fallback / supplement
  if (found.size === 0) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const [{ BrowserMultiFormatReader }, { DecodeHintType }] = await Promise.all([
        import("@zxing/browser"),
        import("@zxing/library"),
      ]);
      const hints = new Map<number, unknown>();
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints);
      const result = await reader.decodeFromImageUrl(objectUrl);
      const val = (result.getText() || "").trim();
      if (val) found.add(val);
    } catch {
      // No barcode found by ZXing
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return Array.from(found);
}

export function LiveBarcodeCamera({
  label,
  onDetected,
  onClose,
  variant = "admin",
}: {
  label: string;
  onDetected: (codes: string[]) => void;
  onClose: () => void;
  variant?: "admin" | "storefront";
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(true);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceIndex, setDeviceIndex] = useState(0);
  const [statusText, setStatusText] = useState("Starting camera...");
  const [cameraError, setCameraError] = useState("");

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        stopCamera();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, stopCamera]);

  useEffect(() => {
    activeRef.current = true;
    setCameraError("");
    setStatusText("Starting camera...");

    async function start() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          "Live camera access is unavailable in this browser context. Use the photo upload button instead."
        );
        return;
      }

      try {
        const selectedDevice = devices[deviceIndex];
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: selectedDevice?.deviceId
            ? { deviceId: { exact: selectedDevice.deviceId } }
            : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (!activeRef.current) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;

        if (devices.length === 0 && navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = all.filter(d => d.kind === "videoinput");
          if (activeRef.current && videoInputs.length > 0) {
            setDevices(videoInputs);
          }
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (!activeRef.current) return;

        setStatusText("Point camera at the S/N barcode");

        const detector = getNativeDetector();
        if (detector) {
          let lastScan = 0;
          const loop = async (now: number) => {
            if (!activeRef.current) return;
            if (now - lastScan >= 180 && video.readyState >= 2) {
              lastScan = now;
              try {
                const hits = await detector.detect(video);
                const values = Array.from(
                  new Set(hits.map(h => (h.rawValue || "").trim()).filter(Boolean))
                );
                if (values.length > 0 && activeRef.current) {
                  stopCamera();
                  onDetected(values);
                  return;
                }
              } catch {
                // Keep scanning
              }
            }
            rafRef.current = requestAnimationFrame(loop);
          };
          rafRef.current = requestAnimationFrame(loop);
        } else {
          const [{ BrowserMultiFormatReader }, { DecodeHintType }] = await Promise.all([
            import("@zxing/browser"),
            import("@zxing/library"),
          ]);
          if (!activeRef.current) return;
          const hints = new Map<number, unknown>();
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints);
          const controls = await reader.decodeFromStream(stream, video, result => {
            if (!result || !activeRef.current) return;
            const val = (result.getText() || "").trim();
            if (val) {
              stopCamera();
              onDetected([val]);
            }
          });
          if (!activeRef.current) {
            controls.stop();
            return;
          }
          zxingControlsRef.current = controls;
        }
      } catch (err) {
        if (!activeRef.current) return;
        const msg = err instanceof Error ? err.message : "Could not open camera.";
        setCameraError(
          msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("denied")
            ? "Camera permission was denied. Allow camera access or use the photo upload button."
            : `Could not start camera: ${msg}`
        );
      }
    }

    void start();

    return () => {
      activeRef.current = false;
      stopCamera();
    };
  }, [deviceIndex, onDetected, stopCamera]);

  const isStorefront = variant === "storefront";

  return (
    <div
      role="region"
      aria-label={`Live barcode scanner for ${label}`}
      className={
        isStorefront
          ? "rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 p-3 space-y-2.5"
          : "rounded-xl border border-[#37baf2]/40 bg-black/30 p-3 space-y-2.5"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-4 h-4 text-[#37baf2] shrink-0" aria-hidden="true" />
          <span
            className={`text-xs font-semibold truncate ${
              isStorefront ? "text-slate-900 dark:text-zinc-100" : "text-zinc-100"
            }`}
          >
            Live Scanner: {label}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {devices.length > 1 && (
            <button
              type="button"
              onClick={() => setDeviceIndex(prev => (prev + 1) % devices.length)}
              aria-label="Switch camera"
              className={
                isStorefront
                  ? "min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 hover:bg-slate-200/70 dark:hover:bg-zinc-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                  : "min-h-[44px] px-2.5 rounded-xl border border-white/10 text-slate-300 hover:bg-white/10 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
              }
            >
              <SwitchCamera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Switch</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close barcode scanner"
            className={
              isStorefront
                ? "min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 hover:bg-slate-200/70 dark:hover:bg-zinc-800 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                : "min-h-[44px] px-2.5 rounded-xl border border-white/10 text-slate-300 hover:bg-white/10 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
            }
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Stop</span>
          </button>
        </div>
      </div>

      {cameraError ? (
        <p
          role="alert"
          className={`text-xs font-medium ${
            isStorefront ? "text-red-700 dark:text-red-300" : "text-rose-300"
          }`}
        >
          {cameraError}
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-black aspect-video max-h-56 w-full">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 h-14 rounded-lg border-2 border-[#37baf2]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          <div className="pointer-events-none absolute bottom-2 inset-x-2 text-center">
            <span className="inline-block rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-medium text-white">
              {statusText}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function ScanActionButtons({
  disabled,
  scanningPhoto,
  cameraOpen,
  onToggleCamera,
  onPhotoSelected,
  variant = "admin",
  scanLabel,
  photoLabel,
}: {
  disabled: boolean;
  scanningPhoto: boolean;
  cameraOpen: boolean;
  onToggleCamera: () => void;
  onPhotoSelected: (file: File) => void;
  variant?: "admin" | "storefront";
  scanLabel?: string;
  photoLabel?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isStorefront = variant === "storefront";
  const idleClass = isStorefront
    ? "border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"
    : "border-white/10 text-slate-300 hover:bg-white/10";
  const activeClass = isStorefront
    ? "border-sky-600 dark:border-[#37baf2] bg-sky-50 dark:bg-[#37baf2]/15 text-sky-800 dark:text-[#37baf2]"
    : "border-[#37baf2] bg-[#37baf2]/15 text-[#37baf2]";

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={onToggleCamera}
        aria-label={cameraOpen ? "Stop live barcode scanner" : "Scan barcode with camera"}
        title={cameraOpen ? "Stop camera" : "Scan barcode with webcam or phone camera"}
        className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
          cameraOpen ? activeClass : idleClass
        }`}
      >
        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{cameraOpen ? "Stop" : (scanLabel || "Scan")}</span>
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        disabled={disabled || scanningPhoto}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onPhotoSelected(file);
        }}
      />
      <button
        type="button"
        disabled={disabled || scanningPhoto}
        onClick={() => fileInputRef.current?.click()}
        aria-label="Upload or take photo of serial barcode"
        title="Upload photo or snap picture of the S/N barcode"
        className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${idleClass}`}
      >
        <ImageUp className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{scanningPhoto ? "Reading..." : (photoLabel || "Photo")}</span>
      </button>
    </div>
  );
}

export function DetectedBarcodePicker({
  codes,
  onPick,
  onDismiss,
  variant = "admin",
}: {
  codes: string[];
  onPick: (code: string) => void;
  onDismiss: () => void;
  variant?: "admin" | "storefront";
}) {
  if (codes.length === 0) return null;
  const isStorefront = variant === "storefront";
  return (
    <div
      className={
        isStorefront
          ? "rounded-xl border border-sky-300 dark:border-[#37baf2]/40 bg-sky-50 dark:bg-[#37baf2]/10 p-2.5 space-y-2 text-xs"
          : "rounded-xl border border-[#37baf2]/40 bg-[#37baf2]/10 p-2.5 space-y-2 text-xs"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`font-semibold flex items-center gap-1.5 ${
            isStorefront ? "text-slate-900 dark:text-zinc-100" : "text-zinc-100"
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 dark:text-[#37baf2] shrink-0" aria-hidden="true" />
          <span>Multiple barcodes found. Pick the S/N:</span>
        </span>
        <button
          type="button"
          onClick={onDismiss}
          className={`text-xs underline cursor-pointer ${
            isStorefront ? "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          Dismiss
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {codes.map(code => (
          <button
            key={code}
            type="button"
            onClick={() => onPick(code)}
            className={
              isStorefront
                ? "min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-sky-500 font-mono text-xs text-slate-950 dark:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
                : "min-h-[44px] px-3 py-1.5 rounded-xl border border-white/15 bg-black/30 hover:border-[#37baf2] font-mono text-xs text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
            }
          >
            {code}
          </button>
        ))}
      </div>
    </div>
  );
}
