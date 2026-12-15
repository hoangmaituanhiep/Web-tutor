import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  deletePendingTeacherAccount,
  listTeacherAccounts,
  setTeacherAccountVerified,
} from '../services/dataStore';
import { ADMIN_EMAIL, type TeacherAccountRecord } from '../types/exam';

interface AdminVerificationPanelProps {
  useDemoMode: boolean;
  onUpdated: () => void;
}

function extractError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) return parsed.error;
  } catch {
    // plain string
  }
  return raw || 'Failed to load teacher accounts.';
}

export const AdminVerificationPanel: React.FC<AdminVerificationPanelProps> = ({
  useDemoMode,
  onUpdated,
}) => {
  const [teachers, setTeachers] = useState<TeacherAccountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTeachers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listTeacherAccounts(useDemoMode);
      setTeachers(list);
    } catch (err) {
      setError(extractError(err));
    } finally {
      setLoading(false);
    }
  }, [useDemoMode]);

  useEffect(() => {
    void loadTeachers();
  }, [loadTeachers]);

  const handleToggleVerify = async (
    teacher: TeacherAccountRecord,
    nextVerified: boolean
  ) => {
    setUpdatingUid(teacher.uid);
    setConfirmRemoveUid(null);
    setError(null);
    try {
      const updated = await setTeacherAccountVerified(
        teacher,
        nextVerified,
        useDemoMode
      );
      setTeachers((prev) =>
        prev.map((item) => (item.uid === updated.uid ? updated : item))
      );
      onUpdated();
    } catch (err) {
      setError(extractError(err));
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleRemovePendingTeacher = async (teacher: TeacherAccountRecord) => {
    setUpdatingUid(teacher.uid);
    setError(null);
    try {
      await deletePendingTeacherAccount(teacher, useDemoMode);
      setTeachers((prev) => prev.filter((item) => item.uid !== teacher.uid));
      setConfirmRemoveUid(null);
      onUpdated();
    } catch (err) {
      setError(extractError(err));
    } finally {
      setUpdatingUid(null);
    }
  };

  const pendingCount = teachers.filter((t) => !t.verified).length;
  const verifiedCount = teachers.filter((t) => t.verified).length;

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#4A5759]/20 pb-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-6 h-6 text-[#4A5759]" />
          <div>
            <h1 className="text-2xl font-bold text-[#4A5759]">
              Teacher Accounts
            </h1>
            <p className="text-xs text-[#4A5759]/75">
              Admin: {ADMIN_EMAIL}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EDAFB8]/60 text-[#4A5759]">
            <Clock className="w-3.5 h-3.5" />
            {pendingCount} Pending
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#B0C4B1] text-[#4A5759]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {verifiedCount} Verified
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadTeachers()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="px-4 py-3 rounded-xl bg-[#F7E1D7] border border-[#EDAFB8] text-xs font-medium text-[#4A5759]">
          {error}
        </div>
      ) : null}

      <div className="bg-white border border-[#DEDBD2] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F7E1D7] border-b border-[#DEDBD2] text-xs font-bold text-[#4A5759]">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Requested</th>
                <th className="px-4 py-3">Verified</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DEDBD2] text-sm text-[#4A5759]">
              {loading && teachers.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-[#4A5759]/75"
                  >
                    Loading...
                  </td>
                </tr>
              ) : teachers.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-[#4A5759]/75"
                  >
                    No teacher accounts.
                  </td>
                </tr>
              ) : (
                teachers.map((teacher) => {
                  const busy = updatingUid === teacher.uid;
                  return (
                    <tr
                      key={teacher.uid}
                      className="hover:bg-[#F7E1D7]/35 transition-colors"
                    >
                      <td className="px-4 py-3 font-semibold">
                        {teacher.displayName}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono">
                        {teacher.email}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5759]/75">
                        {new Date(teacher.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        {teacher.verified ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-[#B0C4B1] text-[#4A5759]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            true
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-[#EDAFB8]/70 text-[#4A5759]">
                            <Clock className="w-3.5 h-3.5" />
                            false
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {teacher.verified ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleToggleVerify(teacher, false)
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EDAFB8]/75 hover:bg-[#EDAFB8] text-[#4A5759] disabled:opacity-60 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Revoke
                          </button>
                        ) : confirmRemoveUid === teacher.uid ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleRemovePendingTeacher(teacher)
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EDAFB8] hover:bg-[#EDAFB8]/85 text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmRemoveUid(null)}
                              className="inline-flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#DEDBD2] hover:bg-[#DEDBD2]/80 text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleToggleVerify(teacher, true)
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Verify
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmRemoveUid(teacher.uid)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EDAFB8]/75 hover:bg-[#EDAFB8] text-[#4A5759] disabled:opacity-60 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remove
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
