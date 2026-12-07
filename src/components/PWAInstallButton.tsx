import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Install Web-tutor App"
        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#F7E1D7] hover:text-white border border-[#DEDBD2]/45 hover:border-[#F7E1D7] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Install Web-tutor on iOS"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#F7E1D7] hover:text-white border border-[#DEDBD2]/45 hover:border-[#F7E1D7] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Install</span>
        </button>

        {showIOSGuide ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#4A5759]/50 p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-[#DEDBD2] p-6 space-y-4 text-[#4A5759]">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">Install Web-tutor</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2 text-xs text-[#4A5759]/90 leading-relaxed list-decimal pl-4">
                <li>
                  Tap{' '}
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Share className="w-3 h-3" /> Share
                  </span>{' '}
                  in Safari.
                </li>
                <li>
                  Tap <span className="font-semibold">Add to Home Screen</span>{' '}
                  to enable mobile app mode &amp; device alerts.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return null;
};
