import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  LogOut,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { isAdminUser } from '../services/dataStore';
import type { AppNotification, UserProfile } from '../types/exam';
import {
  getDeviceNotificationPermission,
  isDeviceNotificationsEnabled,
  requestDeviceNotificationPermission,
  setDeviceNotificationsEnabled,
} from '../utils/deviceNotifications';
import logoImg from '../assets/images/logo.png';
import { PWAInstallButton } from './PWAInstallButton';

export type AppView =
  | 'dashboard'
  | 'upload'
  | 'editor'
  | 'take_test'
  | 'student_result'
  | 'admin_verify';

interface NavbarProps {
  user: UserProfile;
  activeView: AppView;
  notifications: AppNotification[];
  onNavigate: (view: AppView) => void;
  onMarkNotificationRead: (id: string) => void;
  onOpenNotification?: (notif: AppNotification) => void;
  onVerifyFromNotification?: (
    notif: AppNotification,
    approved: boolean
  ) => Promise<void>;
  onSignOut: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  activeView,
  notifications,
  onNavigate,
  onMarkNotificationRead,
  onOpenNotification,
  onVerifyFromNotification,
  onSignOut,
}) => {
  const isTeacher = user.role === 'teacher';
  const isAdmin = isAdminUser(user);
  const [notifOpen, setNotifOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [devicePerm, setDevicePerm] = useState(() =>
    getDeviceNotificationPermission()
  );
  const [deviceAlertsOn, setDeviceAlertsOn] = useState(() =>
    isDeviceNotificationsEnabled()
  );
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setNotifOpen(false);
      }
    };
    if (notifOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [notifOpen]);

  const handleDecision = async (notif: AppNotification, approved: boolean) => {
    if (!onVerifyFromNotification) return;
    setActingId(notif.id);
    try {
      await onVerifyFromNotification(notif, approved);
    } finally {
      setActingId(null);
    }
  };

  const handleToggleDeviceAlerts = async () => {
    const current = getDeviceNotificationPermission();
    setDevicePerm(current);
    if (current === 'unsupported' || current === 'denied') return;
    if (current === 'default') {
      const next = await requestDeviceNotificationPermission();
      setDevicePerm(next);
      setDeviceAlertsOn(next === 'granted');
      return;
    }
    const nextEnabled = !deviceAlertsOn;
    setDeviceNotificationsEnabled(nextEnabled);
    setDeviceAlertsOn(nextEnabled);
  };

  return (
    <header className="relative z-30 shrink-0 bg-[#4A5759] text-white border-b border-[#DEDBD2]/30">
      <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          aria-label="Web-tutor"
          className="inline-flex items-center shrink-0 rounded-lg cursor-pointer hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F7E1D7]"
        >
          {logoFailed ? (
            <span className="text-xl font-bold tracking-tight text-white whitespace-nowrap">
              Web-tutor
            </span>
          ) : (
            <img
              src={logoImg}
              alt="Web-tutor"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="h-11 w-11 object-contain object-bottom rounded-lg bg-[#DEDBD2]/90 pt-0.5"
            />
          )}
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {isTeacher ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  activeView === 'dashboard'
                    ? 'border-[#F7E1D7] text-white'
                    : 'border-transparent text-[#DEDBD2] hover:text-white'
                }`}
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => onNavigate('upload')}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  activeView === 'upload'
                    ? 'border-[#F7E1D7] text-white'
                    : 'border-transparent text-[#DEDBD2] hover:text-white'
                }`}
              >
                Upload
              </button>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => onNavigate('admin_verify')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                    activeView === 'admin_verify'
                      ? 'border-[#F7E1D7] text-white'
                      : 'border-transparent text-[#DEDBD2] hover:text-white'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verify Teachers
                </button>
              ) : null}
            </>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                activeView === 'dashboard'
                  ? 'border-[#F7E1D7] text-white'
                  : 'border-transparent text-[#DEDBD2] hover:text-white'
              }`}
            >
              Exams
            </button>
          )}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline text-xs text-[#F7E1D7] whitespace-nowrap truncate max-w-[190px]">
            {user.displayName} · {isAdmin ? 'Admin' : isTeacher ? 'Teacher' : 'Student'}
          </span>

          {/* Notifications Bell */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
              className="relative p-2 rounded-lg border border-[#DEDBD2]/45 hover:border-[#F7E1D7] text-[#F7E1D7] hover:text-white transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 ? (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EDAFB8] text-[#4A5759] text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              ) : null}
            </button>

            {notifOpen ? (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white text-[#4A5759] border border-[#DEDBD2] rounded-xl shadow-lg overflow-hidden z-50">
                <div className="px-4 py-3 bg-[#F7E1D7] border-b border-[#DEDBD2] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold">
                    Notifications ({notifications.length})
                  </span>
                  <div className="flex items-center gap-2">
                    {devicePerm !== 'unsupported' ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleDeviceAlerts()}
                        disabled={devicePerm === 'denied'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                          devicePerm === 'denied'
                            ? 'bg-[#EDAFB8]/60 text-[#4A5759] opacity-80 cursor-not-allowed'
                            : devicePerm === 'granted' && deviceAlertsOn
                              ? 'bg-[#B0C4B1] text-[#4A5759]'
                              : 'bg-white border border-[#DEDBD2] text-[#4A5759] hover:bg-[#DEDBD2]/40'
                        }`}
                      >
                        {devicePerm === 'granted' && deviceAlertsOn ? (
                          <>
                            <Bell className="w-3 h-3" />
                            Alerts On
                          </>
                        ) : devicePerm === 'denied' ? (
                          <>
                            <BellOff className="w-3 h-3" />
                            Blocked
                          </>
                        ) : (
                          <>
                            <Bell className="w-3 h-3" />
                            Enable Alerts
                          </>
                        )}
                      </button>
                    ) : null}
                    {isAdmin ? (
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate('admin_verify');
                        }}
                        className="text-xs font-semibold underline hover:text-[#4A5759]/80 cursor-pointer"
                      >
                        Teacher Table
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-[#DEDBD2]">
                  {notifications.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-[#4A5759]/70">
                      No notifications.
                    </div>
                  ) : (
                    notifications.map((notif) => (
                      <div
                        key={notif.id}
                        onClick={() => {
                          if (!notif.read) onMarkNotificationRead(notif.id);
                          if (onOpenNotification) {
                            setNotifOpen(false);
                            onOpenNotification(notif);
                          }
                        }}
                        className={`px-4 py-3 space-y-2 transition-colors cursor-pointer ${
                          notif.read
                            ? 'bg-white hover:bg-[#F7E1D7]/25'
                            : 'bg-[#F7E1D7]/45 hover:bg-[#F7E1D7]/65'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold leading-snug">
                            {notif.title}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                              notif.status === 'approved'
                                ? 'bg-[#B0C4B1] text-[#4A5759]'
                                : notif.status === 'pending' ||
                                    notif.status === 'rejected'
                                  ? 'bg-[#EDAFB8]/70 text-[#4A5759]'
                                  : 'bg-[#DEDBD2] text-[#4A5759]'
                            }`}
                          >
                            {notif.status}
                          </span>
                        </div>
                        <p className="text-xs text-[#4A5759]/85 leading-relaxed">
                          {notif.message}
                        </p>
                        {isAdmin &&
                        notif.type === 'teacher_verification_request' &&
                        notif.status === 'pending' &&
                        onVerifyFromNotification ? (
                          <div
                            className="flex items-center gap-2 pt-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={actingId === notif.id}
                              onClick={() => void handleDecision(notif, true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Verify
                            </button>
                            <button
                              type="button"
                              disabled={actingId === notif.id}
                              onClick={() => void handleDecision(notif, false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-[#EDAFB8]/75 hover:bg-[#EDAFB8] text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              Reject
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <PWAInstallButton />

          {isTeacher ? (
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#F7E1D7] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Exam
            </button>
          ) : null}

          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#F7E1D7] hover:text-white border border-[#DEDBD2]/45 hover:border-[#F7E1D7] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
};
