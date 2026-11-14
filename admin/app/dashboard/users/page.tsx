"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Search,
  Loader2,
  RefreshCw,
  Pencil,
  Trash2,
  Crown,
  Shield,
  User as UserIcon,
  X,
  Save,
  Mail,
  AtSign,
  Phone,
  Store,
  MessageCircle,
  Download,
  Coins,
  CheckCircle,
  Clock3,
  TriangleAlert,
  BarChart3,
  Users as UsersIcon,
  MapPin,
} from "lucide-react";
import { usersApi } from "@/lib/eden";
import { timeAgo } from "@/lib/audit-labels";
import { formatDisplayID } from "@/lib/user-format";
import { normalizePhoneInput } from "@/lib/utils";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";

type UserRole = "member" | "vip" | "agent" | "admin";
type UserActivityStatus =
  | "normal"
  | "near_expiry"
  | "expired"
  | "exempt";
type CountedActivityStatus = Exclude<UserActivityStatus, "exempt">;

interface AppUser {
  id: string;
  memberNo: number | null;
  name: string;
  email: string;
  username: string | null;
  displayUsername: string | null;
  image: string | null;
  role: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  addressLine: string | null;
  subdistrict: string | null;
  district: string | null;
  province: string | null;
  postalCode: string | null;
  emailVerified: boolean;
  shopName: string | null;
  lineId: string | null;
  createdAt: string;
  updatedAt: string;
  activityStatus: UserActivityStatus;
  activityStatusLabel: string;
  inactivityDays: number | null;
  daysUntilExpiry: number | null;
  expiresAt: string | null;
  lastBookingAt: string | null;
  activityReferenceAt: string;
  requiresDeletionReview: boolean;
}

const ROLE_META: Record<UserRole, {
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  bg: string;
  text: string;
}> = {
  member: { label: "สมาชิก", icon: UserIcon, bg: "bg-brand-green-50", text: "text-brand-green" },
  vip: { label: "VIP", icon: Crown, bg: "bg-amber-50", text: "text-amber-700" },
  agent: { label: "ตัวแทน", icon: Store, bg: "bg-emerald-50", text: "text-emerald-700" },
  admin: { label: "ผู้ดูแลระบบ", icon: Shield, bg: "bg-sky-50", text: "text-sky-700" },
};

const ACTIVITY_META: Record<UserActivityStatus, {
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  bg: string;
  text: string;
  border: string;
}> = {
  normal: {
    label: "ปกติ",
    description: "ไม่มีรายการน้อยกว่า 25 วัน",
    icon: CheckCircle,
    bg: "bg-emerald-500/10",
    text: "text-emerald-500",
    border: "border-emerald-500/30",
  },
  near_expiry: {
    label: "ใกล้ครบกำหนด",
    description: "ไม่มีรายการ 25–29 วัน",
    icon: Clock3,
    bg: "bg-amber-500/10",
    text: "text-amber-500",
    border: "border-amber-500/30",
  },
  expired: {
    label: "ครบกำหนดแล้ว",
    description: "ไม่มีรายการตั้งแต่ 30 วัน",
    icon: TriangleAlert,
    bg: "bg-rose-500/10",
    text: "text-rose-500",
    border: "border-rose-500/30",
  },
  exempt: {
    label: "ยกเว้นการนับ",
    description: "บัญชีผู้ดูแลระบบ",
    icon: Shield,
    bg: "bg-sky-500/10",
    text: "text-sky-600",
    border: "border-sky-500/30",
  },
};

const COUNTED_ACTIVITY_STATUSES: CountedActivityStatus[] = [
  "normal",
  "near_expiry",
  "expired",
];

function normalizeRole(r: string | null): UserRole {
  const v = (r ?? "").toLowerCase().trim();
  if (v === "admin" || v === "agent" || v === "vip" || v === "member") return v;
  return "member";
}

function fallbackAvatar(identifier: string) {
  const c = (identifier ?? "U").charAt(0).toUpperCase() || "U";
  return `https://placehold.co/200x200/39C848/F7FDF7?text=${encodeURIComponent(c)}`;
}

function userDisplayName(u: Pick<AppUser, "displayUsername" | "name" | "username" | "email">) {
  return (
    u.displayUsername?.trim() ||
    u.name?.trim() ||
    u.username?.trim() ||
    u.email
  );
}

function SelectionCheckbox({
  checked,
  indeterminate = false,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.checked)}
      className="h-4 w-4 rounded border-brand-green-100 accent-brand-green cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
    />
  );
}

export default function UsersPage() {
  const [items, setItems] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all");
  const [activityFilter, setActivityFilter] = useState<"all" | UserActivityStatus>("all");
  const [editing, setEditing] = useState<AppUser | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleteDialogIds, setDeleteDialogIds] = useState<string[]>([]);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Tabs — "list" รายชื่อผู้ใช้ · "summary" สรุปยอดตามบุคคล (เปิดจาก ?tab=summary)
  const [activeTab, setActiveTab] = useState<"list" | "summary">("list");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (t === "summary") setActiveTab("summary");
  }, []);

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const resetListView = () => {
    setCurrentPage(1);
    setSelectedIds(new Set());
  };

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await usersApi.collection.api.v1.users.get();
    if (error) {
      const value = error.value as { message?: string } | undefined;
      toast.error(value?.message ?? `โหลดไม่สำเร็จ (${error.status})`);
      setLoading(false);
      return;
    }
    if (data.ok) setItems(data.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const openDeleteDialog = (ids: string[]) => {
    if (ids.length === 0) return;
    setDeleteDialogIds(ids);
    setDeleteConfirmation("");
  };

  const closeDeleteDialog = () => {
    if (bulkDeleting) return;
    setDeleteDialogIds([]);
    setDeleteConfirmation("");
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((u) => {
      if (roleFilter !== "all" && normalizeRole(u.role) !== roleFilter) return false;
      if (activityFilter !== "all" && u.activityStatus !== activityFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.username ?? "").toLowerCase().includes(q) ||
        (u.displayUsername ?? "").toLowerCase().includes(q) ||
        (u.phone ?? "").includes(q) ||
        (u.shopName ?? "").toLowerCase().includes(q) ||
        (u.lineId ?? "").toLowerCase().includes(q) ||
        formatDisplayID(u.memberNo, u.id).toLowerCase().includes(q) ||
        u.activityStatusLabel.toLowerCase().includes(q)
      );
    });
  }, [items, search, roleFilter, activityFilter]);

  const activityCounts = useMemo(
    () => ({
      normal: items.filter((u) => u.activityStatus === "normal").length,
      near_expiry: items.filter((u) => u.activityStatus === "near_expiry").length,
      expired: items.filter((u) => u.activityStatus === "expired").length,
    }),
    [items]
  );

  // Paginated items
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, currentPage, pageSize]);

  const selectedUsers = useMemo(
    () => items.filter((user) => selectedIds.has(user.id)),
    [items, selectedIds]
  );
  const selectedCount = selectedUsers.length;
  const visibleIds = useMemo(
    () => paginatedItems.map((user) => user.id),
    [paginatedItems]
  );
  const visibleSelectedCount = useMemo(
    () => visibleIds.filter((id) => selectedIds.has(id)).length,
    [selectedIds, visibleIds]
  );
  const allVisibleSelected =
    visibleIds.length > 0 && visibleSelectedCount === visibleIds.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && !allVisibleSelected;
  const deleteDialogUsers = useMemo(() => {
    const targetIds = new Set(deleteDialogIds);
    return items.filter((user) => targetIds.has(user.id));
  }, [deleteDialogIds, items]);

  const handleToggleUserSelection = (id: string, checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleToggleVisibleSelection = (checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      visibleIds.forEach((id) => {
        if (checked) next.add(id);
        else next.delete(id);
      });
      return next;
    });
  };

  const handleConfirmedDelete = async () => {
    if (
      deleteDialogUsers.length === 0 ||
      deleteConfirmation.trim() !== "ตกลง" ||
      bulkDeleting
    ) {
      return;
    }

    const targets = [...deleteDialogUsers];
    setBulkDeleting(true);
    setDeletingId(targets.length === 1 ? targets[0].id : null);
    const toastId = toast.loading(`กำลังลบ ${targets.length} บัญชี...`);
    const deletedIds: string[] = [];
    const failures: Array<{ email: string; message: string }> = [];

    for (const target of targets) {
      try {
        const { data, error } = await usersApi.item.api.v1
          .users({ id: target.id })
          .delete();
        if (error || !data?.ok) {
          const value = error?.value as { message?: string } | undefined;
          failures.push({
            email: target.email,
            message: value?.message ?? "ไม่สามารถลบบัญชีได้",
          });
          continue;
        }
        deletedIds.push(target.id);
      } catch {
        failures.push({
          email: target.email,
          message: "เกิดข้อผิดพลาดระหว่างลบบัญชี",
        });
      }
    }

    const deletedSet = new Set(deletedIds);
    if (deletedIds.length > 0) {
      setItems((previous) => previous.filter((user) => !deletedSet.has(user.id)));
    }
    setSelectedIds((previous) => {
      const next = new Set(previous);
      deletedIds.forEach((id) => next.delete(id));
      return next;
    });
    setBulkDeleting(false);
    setDeletingId(null);
    setDeleteDialogIds([]);
    setDeleteConfirmation("");

    if (failures.length === 0) {
      toast.success("ลบบัญชีเรียบร้อยแล้ว", {
        id: toastId,
        description: `ลบสำเร็จ ${deletedIds.length} บัญชี`,
      });
      return;
    }

    toast.error("ลบบางบัญชีไม่สำเร็จ", {
      id: toastId,
      description: `สำเร็จ ${deletedIds.length} บัญชี · ไม่สำเร็จ ${failures.length} บัญชี (${failures[0].message})`,
    });
  };

  // Handle Export to Excel (CSV with UTF-8 BOM)
  const handleExport = () => {
    const headers = [
      "UID",
      "ชื่อที่แสดง",
      "Username",
      "อีเมล",
      "ชื่อร้าน",
      "ไอดีไลน์เติม Coins",
      "บทบาท (Role)",
      "เบอร์โทรศัพท์",
      "ยืนยันอีเมล",
      "สมัครเมื่อ",
      "สถานะบัญชี",
      "จำนวนวันที่ไม่มีรายการ",
      "วันที่จองล่าสุด",
      "วันที่อ้างอิง",
      "วันครบกำหนด 30 วัน",
      "ต้องตรวจสอบเพื่อลบ",
    ];
    const rows = filtered.map(u => [
      formatDisplayID(u.memberNo, u.id),
      userDisplayName(u),
      u.username || "—",
      u.email,
      u.shopName || "—",
      u.lineId || "—",
      ROLE_META[normalizeRole(u.role)].label,
      u.phone || "—",
      u.emailVerified ? "ยืนยันแล้ว" : "ยังไม่ยืนยัน",
      new Date(u.createdAt).toLocaleString("th-TH"),
      u.activityStatusLabel,
      u.inactivityDays ?? "ไม่นับ",
      u.lastBookingAt ? new Date(u.lastBookingAt).toLocaleString("th-TH") : "ยังไม่เคยจอง",
      new Date(u.activityReferenceAt).toLocaleString("th-TH"),
      u.expiresAt ? new Date(u.expiresAt).toLocaleString("th-TH") : "ยกเว้นการนับ",
      u.requiresDeletionReview ? "ใช่" : "ไม่ใช่",
    ]);
    
    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.map(val => `"${String(val).replace(/"/g, '""')}"`).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `users_${new Date().toISOString().slice(0, 10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("ส่งออกข้อมูลสำเร็จ", { description: `ดาวน์โหลดเรียบร้อยแล้ว (${filtered.length} รายการ)` });
  };

  return (
    <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1400px] w-full mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="font-display font-black text-xl sm:text-2xl text-brand-ink">
            จัดการผู้ใช้
          </h1>
          <p className="text-xs text-brand-ink-soft font-bold mt-0.5">
            ทั้งหมด <b className="text-brand-green">{items.length}</b> คน
            {filtered.length !== items.length && (
              <> · กรองได้ <b className="text-brand-green">{filtered.length}</b></>
            )}
          </p>
        </div>
        <button
          onClick={handleExport}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-extrabold text-sm text-white bg-gradient-to-r from-brand-green to-brand-green-600 shadow-md shadow-brand-green/30 hover:shadow-lg hover:-translate-y-0.5 transition cursor-pointer self-start"
        >
          <Download className="h-4 w-4" />
          <span>ส่งออก Excel</span>
        </button>
      </div>

      {/* Tab switcher */}
      <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-1.5 mb-4 inline-flex gap-1">
        {([
          { key: "list", label: "รายชื่อผู้ใช้", icon: UsersIcon },
          { key: "summary", label: "สรุปยอดตามบุคคล", icon: BarChart3 },
        ] as const).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`px-4 py-2 rounded-xl font-extrabold text-[13px] inline-flex items-center gap-1.5 transition cursor-pointer ${
                active
                  ? "bg-brand-green text-white shadow-md shadow-brand-green/30"
                  : "text-brand-ink-soft hover:text-brand-green hover:bg-brand-green-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {activeTab === "list" && (
        <>
      {/* Account activity status */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        {COUNTED_ACTIVITY_STATUSES.map((status) => {
          const meta = ACTIVITY_META[status];
          const StatusIcon = meta.icon;
          const active = activityFilter === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => {
                setActivityFilter(active ? "all" : status);
                resetListView();
              }}
              aria-pressed={active}
              className={`rounded-2xl border p-4 text-left transition cursor-pointer ${meta.bg} ${meta.border} ${
                active ? "ring-2 ring-offset-2 ring-brand-green shadow-md" : "hover:-translate-y-0.5 hover:shadow-sm"
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className={`inline-flex items-center gap-2 text-sm font-black ${meta.text}`}>
                  <StatusIcon className="h-5 w-5" strokeWidth={2.5} />
                  {meta.label}
                </span>
                <span className={`font-display text-2xl font-black ${meta.text}`}>
                  {activityCounts[status]}
                </span>
              </div>
              <p className="mt-1 text-[11px] font-bold text-brand-ink-soft">
                {meta.description}
                {status === "expired" ? " · รอตรวจสอบเพื่อลบ" : ""}
              </p>
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-3 mb-4 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 -translate-y-1/2 h-4 w-4 text-brand-ink-soft" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetListView();
            }}
            placeholder="ค้นหา ชื่อ/อีเมล/username/เบอร์..."
            className="w-full rounded-xl border border-brand-green-100 bg-brand-paper py-2.5 pl-9 pr-3.5 text-sm font-semibold outline-none focus:border-brand-green focus:ring-4 focus:ring-brand-green/20 text-brand-ink placeholder:text-brand-ink-soft/60"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 bg-brand-paper border border-brand-green-100 rounded-xl p-1">
          {(["all", "member", "vip", "agent", "admin"] as const).map((r) => (
            <button
              key={r}
              onClick={() => {
                setRoleFilter(r);
                resetListView();
              }}
              className={`px-3 py-1.5 rounded-lg text-[11.5px] font-extrabold transition cursor-pointer ${
                roleFilter === r
                  ? "bg-brand-green text-white shadow-sm"
                  : "text-brand-ink-soft hover:text-brand-green"
              }`}
            >
              {r === "all" ? "ทั้งหมด" : ROLE_META[r].label}
            </button>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">กรองตามสถานะบัญชี</span>
          <select
            value={activityFilter}
            onChange={(event) => {
              setActivityFilter(event.target.value as "all" | UserActivityStatus);
              resetListView();
            }}
            className="w-full sm:w-auto rounded-xl border border-brand-green-100 bg-brand-paper px-3 py-2.5 text-sm font-extrabold text-brand-ink outline-none transition cursor-pointer hover:border-brand-green focus:border-brand-green focus:ring-4 focus:ring-brand-green/20"
          >
            <option value="all">ทุกสถานะบัญชี</option>
            <option value="normal">ปกติ</option>
            <option value="near_expiry">ใกล้ครบกำหนด</option>
            <option value="expired">ครบกำหนดแล้ว</option>
            <option value="exempt">ยกเว้นการนับ (Admin)</option>
          </select>
        </label>
        <button
          onClick={load}
          disabled={loading || bulkDeleting}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-brand-green-100 bg-brand-paper text-brand-ink-soft hover:border-brand-green hover:text-brand-green transition cursor-pointer disabled:opacity-50 text-sm font-bold"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>รีเฟรช</span>
        </button>
      </div>

      {selectedCount > 0 && (
        <div className="mb-4 rounded-2xl border border-rose-500/30 bg-brand-surface px-3 py-3 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-lg bg-brand-surface px-3 py-2 text-sm font-black text-brand-ink ring-1 ring-rose-100">
                เลือกแล้ว <b className="mx-1 text-rose-600">{selectedCount}</b> บัญชี
              </span>
              {selectedCount < filtered.length && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(filtered.map((user) => user.id)))}
                  disabled={bulkDeleting}
                  className="inline-flex items-center justify-center rounded-lg border border-brand-green-100 bg-brand-surface px-3 py-2 text-xs font-extrabold text-brand-ink-soft hover:border-brand-green hover:text-brand-green transition cursor-pointer disabled:opacity-50"
                >
                  เลือกที่กรองทั้งหมด ({filtered.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                disabled={bulkDeleting}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-brand-green-100 bg-brand-surface px-3 py-2 text-xs font-extrabold text-brand-ink-soft hover:border-rose-300 hover:text-rose-500 transition cursor-pointer disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                ล้างรายการที่เลือก
              </button>
            </div>
            <button
              type="button"
              onClick={() => openDeleteDialog(selectedUsers.map((user) => user.id))}
              disabled={bulkDeleting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-black text-white shadow-md shadow-rose-600/25 hover:bg-rose-700 transition cursor-pointer disabled:opacity-60"
            >
              {bulkDeleting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              ลบ {selectedCount} บัญชี
            </button>
          </div>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-brand-ink-soft">
          <Loader2 className="h-5 w-5 animate-spin mr-2" />
          <span className="font-bold">กำลังโหลด...</span>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block bg-brand-surface border border-brand-green-100 rounded-2xl overflow-x-auto shadow-xs">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 py-3 pl-4 pr-0">
                    <SelectionCheckbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      disabled={bulkDeleting || paginatedItems.length === 0}
                      label="เลือกผู้ใช้ในหน้านี้"
                      onChange={handleToggleVisibleSelection}
                    />
                  </TableHead>
                  <TableHead className="py-3 px-4">ผู้ใช้</TableHead>
                  <TableHead className="py-3 px-3">ติดต่อ</TableHead>
                  <TableHead className="py-3 px-3">ชื่อร้าน / ไอดีไลน์</TableHead>
                  <TableHead className="py-3 px-3 text-center">Role</TableHead>
                  <TableHead className="py-3 px-3 whitespace-nowrap">สถานะบัญชี</TableHead>
                  <TableHead className="py-3 px-3 whitespace-nowrap">กิจกรรมล่าสุด</TableHead>
                  <TableHead className="py-3 px-3 whitespace-nowrap">ครบกำหนด 30 วัน</TableHead>
                  <TableHead className="py-3 px-3 whitespace-nowrap">สมัครเมื่อ</TableHead>
                  <TableHead className="py-3 px-4 text-right">จัดการ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedItems.map((u) => {
                  const role = normalizeRole(u.role);
                  const RoleIcon = ROLE_META[role].icon;
                  const activity = ACTIVITY_META[u.activityStatus];
                  const ActivityIcon = activity.icon;
                  const displayName = userDisplayName(u);
                  return (
                    <TableRow
                      key={u.id}
                      data-state={selectedIds.has(u.id) ? "selected" : undefined}
                      className={
                        u.requiresDeletionReview
                          ? "[&>td:first-child]:border-l-2 [&>td:first-child]:border-l-rose-500"
                          : ""
                      }
                    >
                      <TableCell className="w-10 py-3 pl-4 pr-0">
                        <SelectionCheckbox
                          checked={selectedIds.has(u.id)}
                          disabled={bulkDeleting || deletingId === u.id}
                          label={`เลือกบัญชี ${displayName}`}
                          onChange={(checked) => handleToggleUserSelection(u.id, checked)}
                        />
                      </TableCell>
                      <TableCell className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={u.image || fallbackAvatar(displayName)}
                            alt={displayName}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover ring-2 ring-brand-green-100"
                          />
                          <div className="min-w-0">
                            <div className="font-display font-extrabold text-[13.5px] text-brand-ink line-clamp-1">
                              {displayName}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {u.username && (
                                <span className="text-[11px] text-brand-ink-soft font-bold">@{u.username}</span>
                              )}
                              <span className="text-[9.5px] bg-brand-green-50 text-brand-green border border-brand-green-100 rounded px-1 font-mono font-bold">
                                ID: {formatDisplayID(u.memberNo, u.id)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-3 px-3 text-[11.5px]">
                        <div className="text-brand-ink-soft font-medium line-clamp-1">{u.email}</div>
                        {u.phone && (
                          <div className="text-brand-ink-soft/70 font-bold mt-0.5">{u.phone}</div>
                        )}
                      </TableCell>
                      <TableCell className="py-3 px-3 text-[11.5px]">
                        {u.shopName ? (
                          <div className="font-extrabold text-brand-ink line-clamp-1">{u.shopName}</div>
                        ) : (
                          <div className="text-brand-ink-soft/40 italic">ไม่มีข้อมูลร้าน</div>
                        )}
                        {u.lineId ? (
                          <div className="text-brand-green font-bold mt-0.5">LINE: {u.lineId}</div>
                        ) : (
                          <div className="text-brand-ink-soft/40 italic text-[10.5px]">ไม่มีไลน์เติมเงิน</div>
                        )}
                      </TableCell>
                      <TableCell className="py-3 px-3 text-center">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black ${ROLE_META[role].bg} ${ROLE_META[role].text}`}>
                          <RoleIcon className="h-3 w-3" strokeWidth={2.5} />
                          {ROLE_META[role].label}
                        </span>
                      </TableCell>
                      <TableCell className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border text-[10.5px] font-black whitespace-nowrap ${activity.bg} ${activity.text} ${activity.border}`}>
                          <ActivityIcon className="h-3 w-3" strokeWidth={2.5} />
                          {activity.label}
                        </span>
                        {u.activityStatus === "exempt" ? (
                          <div className="mt-1 text-[10.5px] font-bold text-sky-600">
                            ไม่นับเงื่อนไข 25/30 วัน
                          </div>
                        ) : (
                          <div className={`mt-1 text-[10.5px] font-bold ${u.requiresDeletionReview ? "text-rose-600" : "text-brand-ink-soft"}`}>
                            ไม่มีรายการ {u.inactivityDays} วัน
                          </div>
                        )}
                        {u.activityStatus === "near_expiry" && (
                          <div className="text-[10px] font-extrabold text-amber-700">
                            เหลือ {u.daysUntilExpiry} วัน
                          </div>
                        )}
                        {u.requiresDeletionReview && (
                          <div className="text-[10px] font-extrabold text-rose-600">
                            รอตรวจสอบเพื่อลบ
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="py-3 px-3 text-[10.5px] font-bold text-brand-ink-soft whitespace-nowrap">
                        <div className="text-brand-ink">
                          {u.lastBookingAt ? "จองล่าสุด" : "ยังไม่เคยจอง"}
                        </div>
                        <div>
                          {new Date(u.activityReferenceAt).toLocaleString("th-TH", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </div>
                      </TableCell>
                      <TableCell className="py-3 px-3 text-[10.5px] font-bold whitespace-nowrap">
                        {u.expiresAt ? (
                          <span className={
                            u.activityStatus === "expired"
                              ? "text-rose-600"
                              : u.activityStatus === "near_expiry"
                                ? "text-amber-700"
                                : "text-brand-ink"
                          }>
                            {new Date(u.expiresAt).toLocaleDateString("th-TH", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        ) : (
                          <span className="text-sky-600">ยกเว้นการนับ</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 px-3 text-[11.5px] font-bold text-brand-ink-soft whitespace-nowrap">
                        {timeAgo(u.createdAt)}
                      </TableCell>
                      <TableCell className="py-3 px-4 text-right">
                        <div className="inline-flex gap-1">
                          <button
                            onClick={() => setEditing(u)}
                            disabled={bulkDeleting}
                            className="w-8 h-8 rounded-lg bg-brand-paper border border-brand-green-100 text-brand-ink-soft hover:border-brand-green hover:bg-brand-green-50 hover:text-brand-green flex items-center justify-center transition cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => openDeleteDialog([u.id])}
                            disabled={bulkDeleting || deletingId === u.id}
                            className="w-8 h-8 rounded-lg bg-brand-paper border border-brand-green-100 text-brand-ink-soft hover:border-rose-400 hover:bg-rose-500/10 hover:text-rose-400 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === u.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {paginatedItems.map((u) => {
              const role = normalizeRole(u.role);
              const RoleIcon = ROLE_META[role].icon;
              const activity = ACTIVITY_META[u.activityStatus];
              const ActivityIcon = activity.icon;
              const displayName = userDisplayName(u);
              return (
                <article
                  key={u.id}
                  className={`bg-brand-surface border rounded-2xl p-3 flex gap-3 shadow-xs ${
                    selectedIds.has(u.id)
                      ? "border-brand-green bg-brand-green-50/40 ring-2 ring-brand-green/15"
                      : u.requiresDeletionReview
                        ? "border-rose-500/40"
                        : "border-brand-green-100"
                  }`}
                >
                  <SelectionCheckbox
                    checked={selectedIds.has(u.id)}
                    disabled={bulkDeleting || deletingId === u.id}
                    label={`เลือกบัญชี ${displayName}`}
                    onChange={(checked) => handleToggleUserSelection(u.id, checked)}
                  />
                  <img
                    src={u.image || fallbackAvatar(displayName)}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover ring-2 ring-brand-green-100 flex-shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-display font-extrabold text-sm text-brand-ink line-clamp-1">{displayName}</div>
                      <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-black flex-shrink-0 ${ROLE_META[role].bg} ${ROLE_META[role].text}`}>
                        <RoleIcon className="h-2.5 w-2.5" strokeWidth={2.5} />
                        {ROLE_META[role].label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <div className="text-[11px] text-brand-ink-soft font-medium line-clamp-1">{u.email}</div>
                      {u.username && (
                        <span className="text-[10.5px] text-brand-green font-extrabold">@{u.username}</span>
                      )}
                      <span className="text-[9px] bg-brand-green-50 text-brand-green border border-brand-green-100 rounded px-1 font-mono font-bold whitespace-nowrap">
                        ID: {formatDisplayID(u.memberNo, u.id)}
                      </span>
                    </div>
                    {(u.shopName || u.lineId) && (
                      <div className="mt-1.5 pt-1.5 border-t border-brand-green-100/40 text-[11px] space-y-0.5">
                        {u.shopName && (
                          <div className="text-brand-ink font-semibold">ร้าน: <span className="font-extrabold">{u.shopName}</span></div>
                        )}
                        {u.lineId && (
                          <div className="text-brand-green font-bold">LINE เติม Coins: {u.lineId}</div>
                        )}
                      </div>
                    )}
                    <div className="mt-2 rounded-xl border border-brand-green-100/70 bg-brand-paper/70 p-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-black ${activity.bg} ${activity.text} ${activity.border}`}>
                          <ActivityIcon className="h-3 w-3" strokeWidth={2.5} />
                          {activity.label}
                        </span>
                        <span className={`text-[10px] font-extrabold ${
                          u.activityStatus === "exempt"
                            ? "text-sky-600"
                            : u.requiresDeletionReview
                              ? "text-rose-600"
                              : "text-brand-ink-soft"
                        }`}>
                          {u.activityStatus === "exempt"
                            ? "ไม่นับเงื่อนไข 25/30 วัน"
                            : `ไม่มีรายการ ${u.inactivityDays} วัน`}
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] font-bold text-brand-ink-soft">
                        {u.lastBookingAt ? "จองล่าสุด" : "เริ่มนับจากวันสมัคร"}{" "}
                        {new Date(u.activityReferenceAt).toLocaleString("th-TH", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </div>
                      {u.activityStatus === "near_expiry" && (
                        <div className="mt-0.5 text-[10px] font-extrabold text-amber-700">
                          เหลืออีก {u.daysUntilExpiry} วันก่อนครบกำหนด
                        </div>
                      )}
                      {u.requiresDeletionReview && (
                        <div className="mt-0.5 text-[10px] font-extrabold text-rose-600">
                          รอแอดมินตรวจสอบเพื่อลบ
                        </div>
                      )}
                      <div className="mt-1 border-t border-brand-green-100/60 pt-1 text-[10px] font-bold text-brand-ink-soft">
                        ครบกำหนด 30 วัน:{" "}
                        <span className={
                          u.expiresAt
                            ? u.activityStatus === "expired"
                              ? "text-rose-600"
                              : u.activityStatus === "near_expiry"
                                ? "text-amber-700"
                                : "text-brand-ink"
                            : "text-sky-600"
                        }>
                          {u.expiresAt
                            ? new Date(u.expiresAt).toLocaleDateString("th-TH", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              })
                            : "ยกเว้นการนับ"}
                        </span>
                      </div>
                    </div>
                    <div className="flex gap-1.5 mt-2">
                      <button onClick={() => setEditing(u)} disabled={bulkDeleting} className="flex-1 py-1.5 rounded-lg text-[11px] font-extrabold bg-brand-paper border border-brand-green-100 text-brand-ink-soft hover:text-brand-green inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50">
                        <Pencil className="h-3 w-3" /> แก้ไข
                      </button>
                      <button onClick={() => openDeleteDialog([u.id])} disabled={bulkDeleting || deletingId === u.id} className="w-9 rounded-lg bg-brand-paper border border-brand-green-100 text-brand-ink-soft hover:text-rose-400 inline-flex items-center justify-center cursor-pointer disabled:opacity-50">
                        {deletingId === u.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          <Pagination
            currentPage={currentPage}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
        </>
      )}

      {activeTab === "summary" && <UserSummaryTab />}

      {deleteDialogUsers.length > 0 && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="ปิดกล่องยืนยัน"
            onClick={closeDeleteDialog}
            className="absolute inset-0 bg-black/65 backdrop-blur-sm cursor-default"
          />
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-users-title"
            aria-describedby="delete-users-description"
            className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-rose-500/30 bg-brand-surface-soft shadow-2xl ring-1 ring-rose-500/20 animate-in fade-in zoom-in-95 duration-150"
          >
            <header className="flex items-start justify-between gap-4 border-b border-rose-500/20 bg-rose-500/10 p-5">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
                  <TriangleAlert className="h-6 w-6" strokeWidth={2.4} />
                </span>
                <div>
                  <h2 id="delete-users-title" className="font-display text-lg font-black text-brand-ink">
                    ยืนยันการลบบัญชี
                  </h2>
                  <p id="delete-users-description" className="mt-1 text-xs font-bold leading-relaxed text-brand-ink-soft">
                    การดำเนินการนี้จะลบบัญชีและ Session ที่เกี่ยวข้องถาวร ไม่สามารถย้อนกลับได้
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeDeleteDialog}
                disabled={bulkDeleting}
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-rose-500/20 bg-brand-surface text-brand-ink-soft hover:text-rose-500 transition cursor-pointer disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="space-y-4 p-5">
              <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 p-3">
                <div className="text-sm font-black text-rose-500">
                  บัญชีที่จะลบทั้งหมด {deleteDialogUsers.length} บัญชี
                </div>
                <div className="mt-2 max-h-32 space-y-1 overflow-y-auto pr-1">
                  {deleteDialogUsers.slice(0, 8).map((user) => (
                    <div key={user.id} className="flex items-center justify-between gap-3 text-[11px] font-bold">
                      <span className="truncate text-brand-ink">{userDisplayName(user)}</span>
                      <span className="truncate text-brand-ink-soft">{user.email}</span>
                    </div>
                  ))}
                  {deleteDialogUsers.length > 8 && (
                    <div className="text-[11px] font-extrabold text-rose-600">
                      และอีก {deleteDialogUsers.length - 8} บัญชี
                    </div>
                  )}
                </div>
              </div>

              <label className="block">
                <span className="text-sm font-extrabold text-brand-ink">
                  พิมพ์คำว่า <strong className="text-rose-600">ตกลง</strong> เพื่อยืนยัน
                </span>
                <input
                  autoFocus
                  value={deleteConfirmation}
                  onChange={(event) => setDeleteConfirmation(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleConfirmedDelete();
                  }}
                  disabled={bulkDeleting}
                  placeholder="พิมพ์คำว่า ตกลง"
                  className="mt-2 w-full rounded-xl border border-rose-200 bg-brand-paper px-3.5 py-3 text-sm font-bold text-brand-ink outline-none transition placeholder:text-brand-ink-soft/50 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/15 disabled:opacity-60"
                />
              </label>
            </div>

            <footer className="flex flex-col-reverse gap-2 border-t border-brand-green-100/60 p-5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeDeleteDialog}
                disabled={bulkDeleting}
                className="rounded-xl border border-brand-green-100 bg-brand-paper px-4 py-2.5 text-sm font-extrabold text-brand-ink-soft hover:border-brand-green hover:text-brand-green transition cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmedDelete}
                disabled={deleteConfirmation.trim() !== "ตกลง" || bulkDeleting}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-black text-white shadow-md shadow-rose-600/20 hover:bg-rose-700 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
              >
                {bulkDeleting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                ยืนยันลบ {deleteDialogUsers.length} บัญชี
              </button>
            </footer>
          </section>
        </div>
      )}

      {/* Edit modal */}
      {editing && (
        <UserEditModal
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
            setEditing(null);
          }}
        />
      )}
    </main>
  );
}

/* ── สรุปยอดตามบุคคล ── */

interface SummaryRow {
  userId: string;
  memberNo: number | null;
  name: string;
  username: string | null;
  role: string | null;
  image: string | null;
  totalBookings: number;
  successOrders: number;
  totalSpent: number;
}

const fmtMoney = (n: number) =>
  new Intl.NumberFormat("en-US").format(Math.max(0, Math.round(n)));

function rankBadge(rank: number) {
  if (rank === 1) return "bg-gradient-to-br from-brand-gold-light to-brand-gold-deep text-brand-ink";
  if (rank === 2) return "bg-gradient-to-br from-zinc-300 to-zinc-400 text-zinc-800";
  if (rank === 3) return "bg-gradient-to-br from-amber-600 to-amber-800 text-white";
  return "bg-brand-green-50 text-brand-ink-soft";
}

function UserSummaryTab() {
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [month, setMonth] = useState(""); // "" = ทุกเดือน · "YYYY-MM" = เดือนที่เลือก

  const monthOptions = useMemo(() => {
    const THAI = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const m = d.getMonth();
      return {
        value: `${d.getFullYear()}-${String(m + 1).padStart(2, "0")}`,
        label: `${THAI[m]} ${d.getFullYear() + 543}`,
      };
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await usersApi.summary.api.v1.users.summary.get({
      query: { month },
    });
    if (error) {
      const v = error.value as { message?: string } | undefined;
      toast.error(v?.message ?? "โหลดสรุปยอดไม่สำเร็จ");
      setLoading(false);
      return;
    }
    if (data.ok) setRows(data.data as SummaryRow[]);
    setLoading(false);
  }, [month]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (roleFilter !== "all" && normalizeRole(r.role) !== roleFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.username ?? "").toLowerCase().includes(q) ||
        formatDisplayID(r.memberNo, r.userId).toLowerCase().includes(q)
      );
    });
  }, [rows, search, roleFilter]);

  const startIndex = (currentPage - 1) * pageSize;
  const paginated = filtered.slice(startIndex, startIndex + pageSize);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-brand-ink-soft">
        <Loader2 className="h-5 w-5 animate-spin mr-2" />
        <span className="font-bold">กำลังโหลด...</span>
      </div>
    );
  }

  if (rows.length === 0 && !month) {
    return (
      <div className="bg-brand-surface border border-brand-green-100 rounded-2xl py-16 text-center text-brand-ink-soft text-sm font-bold">
        ยังไม่มีข้อมูลการจอง
      </div>
    );
  }

  const totalSpentAll = filtered.reduce((s, r) => s + r.totalSpent, 0);
  const totalSuccessAll = filtered.reduce((s, r) => s + r.successOrders, 0);

  return (
    <div className="space-y-4">
      {/* Toolbar — filter เหมือนแท็บรายชื่อผู้ใช้ */}
      <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-3 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 -translate-y-1/2 h-4 w-4 text-brand-ink-soft" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="ค้นหา ชื่อ/username/UID..."
            className="w-full rounded-xl border border-brand-green-100 bg-brand-paper py-2.5 pl-9 pr-3.5 text-sm font-semibold outline-none focus:border-brand-green focus:ring-4 focus:ring-brand-green/20 text-brand-ink placeholder:text-brand-ink-soft/60"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 bg-brand-paper border border-brand-green-100 rounded-xl p-1">
          {(["all", "member", "vip", "agent", "admin"] as const).map((r) => (
            <button
              key={r}
              onClick={() => {
                setRoleFilter(r);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-[11.5px] font-extrabold transition cursor-pointer ${
                roleFilter === r
                  ? "bg-brand-green text-white shadow-sm"
                  : "text-brand-ink-soft hover:text-brand-green"
              }`}
            >
              {r === "all" ? "ทั้งหมด" : ROLE_META[r].label}
            </button>
          ))}
        </div>
        {/* เลือกเดือน */}
        <select
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            setCurrentPage(1);
          }}
          className="rounded-xl border border-brand-green-100 bg-brand-paper py-2.5 px-3 text-sm font-bold text-brand-ink outline-none focus:border-brand-green focus:ring-4 focus:ring-brand-green/20 cursor-pointer"
        >
          <option value="">ทุกเดือน</option>
          {monthOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-brand-green-100 bg-brand-paper text-brand-ink-soft hover:border-brand-green hover:text-brand-green transition cursor-pointer disabled:opacity-50 text-sm font-bold"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>รีเฟรช</span>
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-green-50 text-brand-green flex-shrink-0">
            <UsersIcon className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[11px] font-extrabold text-brand-ink-soft">ผู้ใช้ที่มีการจอง</p>
            <p className="font-display font-black text-xl text-brand-ink">{rows.length}</p>
          </div>
        </div>
        <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-green-50 text-brand-green flex-shrink-0">
            <CheckCircle className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[11px] font-extrabold text-brand-ink-soft">รายการสำเร็จรวม</p>
            <p className="font-display font-black text-xl text-brand-green">{totalSuccessAll}</p>
          </div>
        </div>
        <div className="bg-brand-surface border border-brand-green-100 rounded-2xl p-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 flex-shrink-0">
            <Coins className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[11px] font-extrabold text-brand-ink-soft">ยอดเงินรวม (สำเร็จ)</p>
            <p className="font-display font-black text-xl text-brand-ink">฿{fmtMoney(totalSpentAll)}</p>
          </div>
        </div>
      </div>

      {/* Desktop table */}
      <div className="hidden md:block bg-brand-surface border border-brand-green-100 rounded-2xl overflow-hidden shadow-xs">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="py-3 px-4 w-16 text-center">อันดับ</TableHead>
              <TableHead className="py-3 px-3">ผู้ใช้</TableHead>
              <TableHead className="py-3 px-3 text-center">Role</TableHead>
              <TableHead className="py-3 px-3 text-center">จำนวนการจอง</TableHead>
              <TableHead className="py-3 px-3 text-center">รายการสำเร็จ</TableHead>
              <TableHead className="py-3 px-4 text-right">ยอดเงิน (สำเร็จ)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.map((r, i) => {
              const rank = startIndex + i + 1;
              const meta = ROLE_META[normalizeRole(r.role)];
              const RoleIcon = meta.icon;
              return (
                <TableRow key={r.userId}>
                  <TableCell className="py-3 px-4 text-center">
                    <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full font-black text-[12px] ${rankBadge(rank)}`}>
                      {rank}
                    </span>
                  </TableCell>
                  <TableCell className="py-3 px-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={r.image || fallbackAvatar(r.name)}
                        alt={r.name}
                        className="w-9 h-9 rounded-full object-cover ring-2 ring-brand-green-100 flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-extrabold text-[13px] text-brand-ink truncate">{r.name}</div>
                        <div className="text-[10.5px] font-bold text-brand-ink-soft truncate">
                          {r.username ? `@${r.username} · ` : ""}
                          {formatDisplayID(r.memberNo, r.userId)}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="py-3 px-3 text-center">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${meta.bg} ${meta.text}`}>
                      <RoleIcon className="h-3 w-3" />
                      {meta.label}
                    </span>
                  </TableCell>
                  <TableCell className="py-3 px-3 text-center font-black text-brand-ink">{r.totalBookings}</TableCell>
                  <TableCell className="py-3 px-3 text-center font-extrabold text-brand-green">{r.successOrders}</TableCell>
                  <TableCell className="py-3 px-4 text-right font-black text-brand-ink">฿{fmtMoney(r.totalSpent)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Mobile cards */}
      <div className="md:hidden space-y-2.5">
        {paginated.map((r, i) => {
          const rank = startIndex + i + 1;
          const meta = ROLE_META[normalizeRole(r.role)];
          return (
            <div key={r.userId} className="bg-brand-surface border border-brand-green-100 rounded-2xl p-3 flex items-center gap-3">
              <span className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full font-black text-[13px] ${rankBadge(rank)}`}>{rank}</span>
              <img src={r.image || fallbackAvatar(r.name)} alt={r.name} className="w-10 h-10 rounded-full object-cover ring-2 ring-brand-green-100 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-extrabold text-[13px] text-brand-ink truncate">{r.name}</div>
                <div className="text-[10.5px] font-bold text-brand-ink-soft truncate">
                  {formatDisplayID(r.memberNo, r.userId)} · {meta.label}
                </div>
                <div className="flex gap-3 mt-1 text-[11px] font-bold">
                  <span className="text-brand-ink-soft">จอง <b className="text-brand-ink">{r.totalBookings}</b></span>
                  <span className="text-brand-ink-soft">สำเร็จ <b className="text-brand-green">{r.successOrders}</b></span>
                </div>
              </div>
              <div className="text-right flex-shrink-0">
                <div className="text-[10px] font-bold text-brand-ink-soft">ยอด</div>
                <div className="font-black text-[13px] text-brand-ink">฿{fmtMoney(r.totalSpent)}</div>
              </div>
            </div>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <div className="bg-brand-surface border border-brand-green-100 rounded-2xl py-12 text-center text-brand-ink-soft text-sm font-bold">
          ไม่พบผู้ใช้ที่ตรงกับการค้นหา
        </div>
      )}

      {/* Pagination */}
      <Pagination
        currentPage={currentPage}
        totalItems={filtered.length}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />
    </div>
  );
}

/* ── Edit modal ── */

const editLabelCls =
  "block text-[12.5px] font-extrabold text-brand-ink mb-2 inline-flex items-center gap-1.5";
const editInputCls =
  "w-full rounded-xl border border-brand-green-100 bg-brand-paper py-2.5 px-3.5 text-sm font-semibold outline-none focus:border-brand-green focus:ring-4 focus:ring-brand-green/20 text-brand-ink placeholder:text-brand-ink-soft/60 disabled:bg-brand-paper/60 disabled:text-brand-ink-soft disabled:cursor-not-allowed";

/**
 * แปลง error จาก Eden เป็นข้อความสำหรับ toast
 * - ข้อความ error ที่กำหนดเองใน schema (เช่น เบอร์โทร) มาเป็น string ล้วน
 * - validation error ปกติบน production ของ Elysia ไม่มี message มาให้ (มีแค่ type/on/found)
 */
function saveErrorDescription(status: number, value: unknown): string {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object") {
    const v = value as { message?: unknown; type?: unknown };
    if (typeof v.message === "string" && v.message.trim()) return v.message;
    if (v.type === "validation") {
      return "ข้อมูลบางช่องไม่ถูกต้องหรือยาวเกินกำหนด กรุณาตรวจสอบอีกครั้ง";
    }
  }
  return `เกิดข้อผิดพลาด (HTTP ${status})`;
}

function UserEditModal({
  user,
  onClose,
  onSaved,
}: {
  user: AppUser;
  onClose: () => void;
  onSaved: (u: AppUser) => void;
}) {
  const [email, setEmail] = useState(user.email);
  const [username, setUsername] = useState(user.username ?? "");
  const [displayUsername, setDisplayUsername] = useState(userDisplayName(user));
  const [phone, setPhone] = useState(normalizePhoneInput(user.phone ?? ""));
  const [firstName, setFirstName] = useState(user.firstName ?? "");
  const [lastName, setLastName] = useState(user.lastName ?? "");
  const [addressLine, setAddressLine] = useState(user.addressLine ?? "");
  const [subdistrict, setSubdistrict] = useState(user.subdistrict ?? "");
  const [district, setDistrict] = useState(user.district ?? "");
  const [province, setProvince] = useState(user.province ?? "");
  const [postalCode, setPostalCode] = useState(user.postalCode ?? "");
  const [shopName, setShopName] = useState(user.shopName ?? "");
  const [lineId, setLineId] = useState(user.lineId ?? "");
  const [role, setRole] = useState<UserRole>(normalizeRole(user.role));
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (saving) return;

    const nextEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      toast.warning("รูปแบบอีเมลไม่ถูกต้อง");
      return;
    }

    const nextUsername = username.trim();
    if (!nextUsername) {
      toast.warning("ต้องระบุ Username");
      return;
    }
    if (nextUsername.length < 3 || nextUsername.length > 30) {
      toast.warning("Username ต้องมี 3-30 ตัวอักษร");
      return;
    }

    const nextDisplayUsername = displayUsername.trim() || nextUsername;
    if (nextDisplayUsername.length > 120) {
      toast.warning("ชื่อที่แสดงต้องไม่เกิน 120 ตัวอักษร");
      return;
    }

    if (phone && !/^\d{10}$/.test(phone)) {
      toast.warning("เบอร์โทรศัพท์ต้องเป็นตัวเลข 10 หลัก");
      return;
    }
    if (postalCode && !/^\d{5}$/.test(postalCode)) {
      toast.warning("รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก");
      return;
    }
    if (shopName.trim().length > 1000) {
      toast.warning("ชื่อร้านต้องไม่เกิน 1000 ตัวอักษร");
      return;
    }
    if (lineId.trim().length > 1000) {
      toast.warning("ไอดีไลน์ต้องไม่เกิน 1000 ตัวอักษร");
      return;
    }

    setSaving(true);
    const tId = toast.loading("กำลังบันทึก...");
    try {
      const { data, error } = await usersApi.item.api.v1
        .users({ id: user.id })
        .patch({
          email: nextEmail,
          username: nextUsername,
          displayUsername: nextDisplayUsername,
          name: nextDisplayUsername,
          phone: phone.trim() || null,
          firstName: firstName.trim() || null,
          lastName: lastName.trim() || null,
          addressLine: addressLine.trim() || null,
          subdistrict: subdistrict.trim() || null,
          district: district.trim() || null,
          province: province.trim() || null,
          postalCode: postalCode.trim() || null,
          role,
          shopName: shopName.trim() || null,
          lineId: lineId.trim() || null,
        });
      if (error) {
        toast.error("บันทึกไม่สำเร็จ", {
          id: tId,
          description: saveErrorDescription(error.status, error.value),
        });
        return;
      }
      toast.success(data.message ?? "อัปเดตแล้ว", { id: tId });
      onSaved({ ...user, ...data.data });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={onClose} />
      <div className="relative w-full max-w-3xl max-h-[92vh] bg-brand-surface-soft border border-brand-green-100 rounded-t-3xl sm:rounded-3xl shadow-2xl ring-1 ring-brand-green/20 flex flex-col animate-in fade-in zoom-in-95 duration-200">
        <header className="flex items-center justify-between p-5 border-b border-brand-green-100/60 flex-shrink-0">
          <div className="min-w-0">
            <h3 className="font-display font-black text-lg text-brand-ink">แก้ไขผู้ใช้</h3>
          </div>
          <button onClick={onClose} className="w-9 h-9 rounded-full bg-brand-surface border border-brand-green-100 flex items-center justify-center text-brand-ink-soft hover:text-brand-green cursor-pointer">
            <X className="h-4.5 w-4.5" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center gap-3 rounded-2xl border border-brand-green-100 bg-brand-surface p-3">
            <img
              src={user.image || fallbackAvatar(displayUsername || username || email)}
              alt={displayUsername || username || email}
              referrerPolicy="no-referrer"
              className="h-14 w-14 rounded-full object-cover ring-2 ring-brand-green-100"
            />
            <div className="min-w-0">
              <div className="font-display font-black text-brand-ink truncate">
                {displayUsername || username || "ไม่มีชื่อที่แสดง"}
              </div>
              <div className="text-[11px] font-bold text-brand-ink-soft truncate">
                {email || "ไม่มีอีเมล"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
              <label className={editLabelCls}>
              <Mail className="h-3.5 w-3.5 text-brand-green" />
              อีเมล
            </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={editInputCls}
              />
          </div>
          <div>
              <label className={editLabelCls}>
              <UserIcon className="h-3.5 w-3.5 text-brand-green" />
              ชื่อที่แสดง
            </label>
              <input
                value={displayUsername}
                onChange={(e) => setDisplayUsername(e.target.value)}
                maxLength={120}
                placeholder="เช่น BonusShop หรือ OrmorCoins"
                className={editInputCls}
              />
          </div>
          <div>
              <label className={editLabelCls}>
              <AtSign className="h-3.5 w-3.5 text-brand-green" />
              Username สำหรับเข้าสู่ระบบ
            </label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={30}
                autoComplete="username"
                placeholder="username สำหรับเข้าสู่ระบบ"
                className={editInputCls}
              />
          </div>
            <div>
              <label className={editLabelCls}>
              <Phone className="h-3.5 w-3.5 text-brand-green" />
              เบอร์โทร
            </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(normalizePhoneInput(e.target.value))}
                inputMode="numeric"
                maxLength={10}
                pattern="[0-9]{10}"
                placeholder="เบอร์โทรศัพท์ 10 หลัก"
                className={editInputCls}
              />
          </div>
          <div>
              <label className={editLabelCls}>
                <Store className="h-3.5 w-3.5 text-brand-green" />
                ชื่อร้านปัจจุบัน
              </label>
              <input
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                maxLength={1000}
                placeholder="ไม่มีข้อมูลร้าน"
                className={editInputCls}
              />
          </div>
          <div>
              <label className={editLabelCls}>
                <MessageCircle className="h-3.5 w-3.5 text-brand-green" />
              ไอดีไลน์ปัจจุบันที่ใช้เติม Coins
            </label>
              <input
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                maxLength={1000}
                placeholder="ไม่มีไลน์เติมเงิน"
                className={editInputCls}
              />
            </div>
          </div>

          <section className="rounded-2xl border border-brand-green-100 bg-brand-surface p-4">
            <div className="mb-4 flex items-start gap-2">
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-brand-green-50 text-brand-green">
                <MapPin className="h-4.5 w-4.5" />
              </span>
              <div>
                <h4 className="text-sm font-black text-brand-ink">
                  ชื่อและที่อยู่สำหรับการจอง
                </h4>
                <p className="mt-0.5 text-[10.5px] font-bold text-brand-ink-soft">
                  เป็นข้อมูลเริ่มต้นในโปรไฟล์ ไม่เปลี่ยนข้อมูล Snapshot ของออเดอร์เก่า
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className={editLabelCls}>ชื่อจริง</label>
                <input
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  maxLength={120}
                  placeholder="ยังไม่ได้ระบุชื่อจริง"
                  className={editInputCls}
                />
              </div>
              <div>
                <label className={editLabelCls}>นามสกุล</label>
                <input
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  maxLength={120}
                  placeholder="ยังไม่ได้ระบุนามสกุล"
                  className={editInputCls}
                />
              </div>
              <div className="md:col-span-2">
                <label className={editLabelCls}>ที่อยู่</label>
                <textarea
                  value={addressLine}
                  onChange={(event) => setAddressLine(event.target.value)}
                  rows={3}
                  maxLength={1000}
                  placeholder="บ้านเลขที่ หมู่ ซอย ถนน อาคาร หรือรายละเอียดเพิ่มเติม"
                  className={`${editInputCls} resize-y`}
                />
              </div>
              <div>
                <label className={editLabelCls}>จังหวัด</label>
                <input
                  value={province}
                  onChange={(event) => setProvince(event.target.value)}
                  maxLength={120}
                  placeholder="ยังไม่ได้ระบุจังหวัด"
                  className={editInputCls}
                />
              </div>
              <div>
                <label className={editLabelCls}>อำเภอ / เขต</label>
                <input
                  value={district}
                  onChange={(event) => setDistrict(event.target.value)}
                  maxLength={120}
                  placeholder="ยังไม่ได้ระบุอำเภอ / เขต"
                  className={editInputCls}
                />
              </div>
              <div>
                <label className={editLabelCls}>ตำบล / แขวง</label>
                <input
                  value={subdistrict}
                  onChange={(event) => setSubdistrict(event.target.value)}
                  maxLength={120}
                  placeholder="ยังไม่ได้ระบุตำบล / แขวง"
                  className={editInputCls}
                />
              </div>
              <div>
                <label className={editLabelCls}>รหัสไปรษณีย์</label>
                <input
                  value={postalCode}
                  onChange={(event) =>
                    setPostalCode(
                      event.target.value.replace(/\D/g, "").slice(0, 5)
                    )
                  }
                  inputMode="numeric"
                  maxLength={5}
                  pattern="[0-9]{5}"
                  placeholder="รหัสไปรษณีย์ 5 หลัก"
                  className={editInputCls}
                />
              </div>
            </div>
          </section>

          <div>
            <label className="block text-[12.5px] font-extrabold text-brand-ink mb-2">Role</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(["member", "vip", "agent", "admin"] as const).map((r) => {
                const Icon = ROLE_META[r].icon;
                const active = role === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={`py-3 rounded-xl text-[12px] font-extrabold inline-flex flex-col items-center gap-1 transition cursor-pointer ${
                      active
                        ? "bg-brand-green text-white shadow-md shadow-brand-green/30"
                        : "bg-brand-paper border border-brand-green-100 text-brand-ink-soft hover:text-brand-green"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {ROLE_META[r].label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <footer className="flex gap-3 p-5 border-t border-brand-green-100/60 flex-shrink-0">
          <button onClick={onClose} disabled={saving} className="flex-1 py-3 rounded-xl font-extrabold text-sm border border-brand-coral/40 bg-brand-coral/10 text-brand-coral hover:bg-brand-coral/20 cursor-pointer disabled:opacity-60">
            ยกเลิก
          </button>
          <button onClick={handleSave} disabled={saving} className="flex-1 py-3 rounded-xl font-extrabold text-sm text-white bg-gradient-to-r from-brand-green to-brand-green-600 shadow-md shadow-brand-green/30 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            บันทึก
          </button>
        </footer>
      </div>
    </div>
  );
}
