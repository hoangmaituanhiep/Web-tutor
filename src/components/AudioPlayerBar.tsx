import React, { useEffect, useRef, useState } from 'react';
import {
  Lock,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { resolveMediaUrl } from '../services/mediaStore';
import type { AudioTrack, ListeningMode } from '../types/exam';
import { formatDuration } from '../utils/grading';

interface AudioPlayerBarProps {
  track: AudioTrack;
  sectionTitle: string;
  startTime?: number;
  mode: ListeningMode;
  isReviewUnlocked?: boolean;
}

export const AudioPlayerBar: React.FC<AudioPlayerBarProps> = ({
  track,
  sectionTitle,
  startTime = 0,
  mode,
  isReviewUnlocked = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [hasCompletedStrict, setHasCompletedStrict] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.durationSeconds || 0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  const isStrict = mode === 'strict' && !isReviewUnlocked;

  useEffect(() => {
    let active = true;
    setIsPlaying(false);
    setHasStartedOnce(false);
    setHasCompletedStrict(false);
    setCurrentTime(startTime);

    resolveMediaUrl(track.url, track.indexedDbKey).then((resolved) => {
      if (active) {
        setSrcUrl(resolved);
      }
    });
    return () => {
      active = false;
    };
  }, [track.id, track.url, track.indexedDbKey, startTime]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = isStrict ? 1 : playbackRate;
  }, [playbackRate, isStrict]);

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (Number.isFinite(audio.duration)) {
      setDuration(audio.duration);
    }
    if (startTime > 0 && startTime < audio.duration) {
      audio.currentTime = startTime;
      setCurrentTime(startTime);
    }
  };

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !srcUrl) return;

    if (isStrict) {
      if (hasStartedOnce || hasCompletedStrict) return;
      try {
        await audio.play();
        setIsPlaying(true);
        setHasStartedOnce(true);
      } catch {
        // Autoplay or playback error
      }
      return;
    }

    if (audio.paused) {
      await audio.play();
      setIsPlaying(true);
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (newTime: number) => {
    if (isStrict) return;
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(duration || 0, newTime));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const progressPct =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="sticky top-16 z-20 bg-white border-b border-slate-200 px-6 py-3">
      <audio
        ref={audioRef}
        src={srcUrl || undefined}
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={() => {
          if (audioRef.current) {
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (isStrict) {
            setHasCompletedStrict(true);
          }
        }}
      />

      <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            disabled={
              !srcUrl || (isStrict && (hasStartedOnce || hasCompletedStrict))
            }
            onClick={handleTogglePlay}
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              isStrict && hasStartedOnce
                ? 'bg-slate-200 text-slate-600'
                : 'bg-indigo-600 hover:bg-indigo-700 text-white'
            }`}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          >
            {isPlaying ? (
              isStrict ? (
                <Lock className="w-4 h-4" />
              ) : (
                <Pause className="w-4 h-4" />
              )
            ) : (
              <Play className="w-4 h-4 ml-0.5" />
            )}
          </button>

          {!isStrict ? (
            <button
              type="button"
              onClick={() => handleSeek(currentTime - 10)}
              title="Rewind 10 seconds"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              10s
            </button>
          ) : null}

          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 truncate">
              {sectionTitle} · {track.label}
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-2">
              {isStrict ? (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <Lock className="w-3 h-3" />
                  {hasCompletedStrict
                    ? 'Exam Audio Completed (Single Pass)'
                    : hasStartedOnce
                      ? 'Exam Mode Active — Pause & Seek Locked'
                      : 'Strict Exam Mode — Plays Once'}
                </span>
              ) : (
                <span>
                  {isReviewUnlocked
                    ? 'Review Mode — Full Scrubbing Unlocked'
                    : 'Practice Mode — Replay & Seek Enabled'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Scrubber */}
        <div className="flex-1 min-w-[220px] max-w-md flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
            {formatDuration(currentTime)}
          </span>
          {isStrict ? (
            <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          ) : (
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.5}
              value={currentTime}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Audio playback position"
              className="flex-1 accent-indigo-600 cursor-pointer"
            />
          )}
          <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
            {formatDuration(duration)}
          </span>
        </div>

        {/* Speed & Volume */}
        <div className="flex items-center gap-3 shrink-0">
          {!isStrict ? (
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
              {[0.75, 1, 1.25].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                    playbackRate === rate
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              aria-label="Audio volume"
              className="w-20 accent-indigo-600 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
