"use client";

import { useEffect, useMemo, useState } from "react";
import { upload } from "@vercel/blob/client";
import QRCode from "qrcode";
import {
  IconAlert,
  IconActivity,
  IconCheck,
  IconClock,
  IconCode,
  IconDatabase,
  IconHome,
  IconMessage,
  IconPhone,
  IconPlus,
  IconSend,
} from "@/components/Icons";

type TabId = "overview" | "messages" | "devices" | "api";

interface ProjectRow {
  id: string;
  name: string;
  api_key_prefix: string;
  daily_quota: number;
  is_active: boolean;
}

interface DeviceRow {
  id: string;
  name: string;
  device_token_prefix: string;
  sim_slot: number | null;
  max_per_window: number;
  used_in_window: number;
  has_fcm: boolean;
  last_seen_at: string | null;
  is_active: boolean;
}

interface JobRow {
  id: string;
  project_name: string;
  to_number: string;
  priority_label: string;
  status: string;
  attempts: number;
  error_message: string | null;
  created_at: string;
}

interface DailyCountRow {
  day: string;
  count: number;
}

interface ApkReleaseRow {
  id: string;
  version_name: string;
  file_name: string;
  blob_url: string;
  size_bytes: string | number;
  uploaded_by: string | null;
  created_at: string;
}

const ONLINE_THRESHOLD_MS = 20 * 60 * 1000;

function getDevicePresence(device: DeviceRow | null): {
  state: "online" | "stale" | "unknown" | "none";
  label: string;
  dotClass: string;
  pillClass: string;
} {
  if (!device) {
    return { state: "none", label: "No device", dotClass: "red-dot", pillClass: "pill failed" };
  }
  if (!device.last_seen_at) {
    return { state: "unknown", label: "Never seen", dotClass: "amber-dot", pillClass: "pill pending" };
  }
  const ageMs = Date.now() - new Date(device.last_seen_at).getTime();
  if (ageMs <= ONLINE_THRESHOLD_MS) {
    return { state: "online", label: "Online", dotClass: "green-dot", pillClass: "pill" };
  }
  return { state: "stale", label: "Offline / stale", dotClass: "amber-dot", pillClass: "pill pending" };
}

export default function HomePage() {
  const [tab, setTab] = useState<TabId>("overview");
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [oidcConfigured, setOidcConfigured] = useState<boolean>(true);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [unlocked, setUnlocked] = useState(false);
  const [healthOk, setHealthOk] = useState<boolean | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [dailyCounts, setDailyCounts] = useState<DailyCountRow[]>([]);
  const [jobSummary, setJobSummary] = useState({ total: 0, sent: 0, queued: 0, failed: 0 });
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, totalJobs: 0, totalPages: 1 });

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const [newProjectName, setNewProjectName] = useState("");
  const [createdApiKey, setCreatedApiKey] = useState("");
  const [copiedApiKey, setCopiedApiKey] = useState(false);

  const [newDeviceName, setNewDeviceName] = useState("");
  const [createdDeviceToken, setCreatedDeviceToken] = useState("");
  const [copiedDeviceToken, setCopiedDeviceToken] = useState(false);
  const [latestApk, setLatestApk] = useState<ApkReleaseRow | null>(null);
  const [apkVersion, setApkVersion] = useState("0.1.1");
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [apkUploading, setApkUploading] = useState(false);
  const [apkStatus, setApkStatus] = useState("");
  const [pairingSession, setPairingSession] = useState<{
    deviceId: string;
    deviceName: string;
    expiresAt: string;
    qrDataUrl: string;
  } | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState<number>(0);
  const [pairingLoadingId, setPairingLoadingId] = useState<string | null>(null);

  const [testApiKey, setTestApiKey] = useState("");
  const [testTo, setTestTo] = useState("");
  const [testBody, setTestBody] = useState("");
  const [testPriority, setTestPriority] = useState<"OTP" | "BATCH">("OTP");
  const [testIdempotencyKey, setTestIdempotencyKey] = useState("");
  const [testResult, setTestResult] = useState("");
  const [apiOrigin, setApiOrigin] = useState("https://sms-gateway-hub.vercel.app");
  const [snippetCopied, setSnippetCopied] = useState(false);

  const [directProjectId, setDirectProjectId] = useState("");
  const [directDeviceId, setDirectDeviceId] = useState("");
  const [directTo, setDirectTo] = useState("");
  const [directBody, setDirectBody] = useState("");
  const [directPriority, setDirectPriority] = useState<"OTP" | "BATCH">("OTP");
  const [directSending, setDirectSending] = useState(false);
  const [directJob, setDirectJob] = useState<{ id: string; status: string; error_message?: string | null } | null>(null);
  const [directStatuses, setDirectStatuses] = useState<string[]>([]);
  const [directNote, setDirectNote] = useState("");

  useEffect(() => {
    setApiOrigin(window.location.origin);
    fetch("/api/health")
      .then((r) => setHealthOk(r.ok))
      .catch(() => setHealthOk(false));

    const authError = new URLSearchParams(window.location.search).get("authError");
    if (authError) {
      setStatusMsg(`Sign-in failed: ${authError.replaceAll("_", " ")}`);
      window.history.replaceState({}, "", "/");
    }

    fetch("/api/auth/me")
      .then(async (r) => {
        const data = (await r.json()) as {
          authenticated?: boolean;
          email?: string;
          oidcConfigured?: boolean;
        };
        setOidcConfigured(Boolean(data.oidcConfigured));
        if (r.ok && data.authenticated && data.email) {
          setAdminEmail(data.email);
          await loadOverview();
        }
      })
      .catch(() => {
        // Unauthenticated
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  useEffect(() => {
    if (!directJob?.id || !unlocked) return;
    let active = true;
    const deadline = Date.now() + 15_000;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      try {
        const res = await fetch(`/api/admin/test-sms/${directJob.id}`);
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setDirectNote(data.error ?? `Status check failed (${res.status})`);
          return;
        }
        const job = data.job as { id: string; status: string; error_message?: string | null };
        setDirectJob(job);
        setDirectStatuses((statuses) => statuses[statuses.length - 1] === job.status ? statuses : [...statuses, job.status]);
        if (["SENT", "DELIVERED", "FAILED", "EXPIRED"].includes(job.status)) {
          setDirectNote(job.error_message ? `${job.status}: ${job.error_message}` : job.status);
          if (unlocked) void loadOverview();
          return;
        }
        if (Date.now() >= deadline) {
          setDirectNote(`Stopped live updates after 15 seconds. Latest status: ${job.status}.`);
          return;
        }
        setDirectNote(`Watching job · latest status ${job.status}`);
        timer = setTimeout(poll, 2000);
      } catch {
        if (active) setDirectNote("Could not refresh status. Check the Messages list for updates.");
      }
    };

    setDirectNote(`Watching job · latest status ${directJob.status}`);
    timer = setTimeout(poll, 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [directJob?.id, unlocked]);

  useEffect(() => {
    if (tab !== "devices") {
      setPairingSession(null);
      return;
    }
    if (!pairingSession) return;
    const updateCountdown = () => {
      const secs = Math.max(
        0,
        Math.floor((new Date(pairingSession.expiresAt).getTime() - Date.now()) / 1000)
      );
      setPairingSecondsLeft(secs);
    };
    updateCountdown();
    const id = setInterval(updateCountdown, 1000);
    return () => clearInterval(id);
  }, [tab, pairingSession]);

  async function loadOverview(targetPage = page, targetStatus = statusFilter, targetQuery = search) {
    setStatusMsg("Syncing gateway state...");
    const qs = new URLSearchParams({
      page: String(targetPage),
      pageSize: "25",
      status: targetStatus,
      q: targetQuery.trim(),
    });
    const res = await fetch(`/api/admin/overview?${qs.toString()}`);
    if (!res.ok) {
      setUnlocked(false);
      setStatusMsg(`Session expired or unauthorized (${res.status}). Sign in again.`);
      return;
    }
    const data = await res.json();
    setProjects(data.projects ?? []);
    if (!directProjectId && data.projects?.length) {
      setDirectProjectId(data.projects.find((project: ProjectRow) => project.is_active)?.id ?? "");
    }
    setDevices(data.devices ?? []);
    setJobs(data.jobs ?? []);
    if (data.pagination) {
      setPagination(data.pagination);
      setPage(data.pagination.page);
    }
    if (data.jobSummary) {
      setJobSummary(data.jobSummary);
    }
    setDailyCounts(data.dailyCounts ?? []);
    setLatestApk(data.latestApk ?? null);
    setUnlocked(true);
    setStatusMsg("");
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUnlocked(false);
    setAdminEmail(null);
    setProjects([]);
    setDevices([]);
    setJobs([]);
    setDailyCounts([]);
    setStatusMsg("Signed out.");
  }

  async function copySecret(value: string, which: "api" | "device") {
    try {
      await navigator.clipboard.writeText(value);
      if (which === "api") {
        setCopiedApiKey(true);
        setTimeout(() => setCopiedApiKey(false), 2000);
      } else {
        setCopiedDeviceToken(true);
        setTimeout(() => setCopiedDeviceToken(false), 2000);
      }
    } catch {
      setStatusMsg("Clipboard copy unavailable; copy the token manually.");
    }
  }

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    const res = await fetch("/api/admin/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newProjectName.trim() }),
    });
    const data = await res.json();
    if (res.ok) {
      setCreatedApiKey(data.apiKey);
      setCopiedApiKey(false);
      setNewProjectName("");
      await loadOverview();
    } else {
      setStatusMsg(data.error ?? "Failed to create project");
    }
  }

  async function createDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!newDeviceName.trim()) return;
    const res = await fetch("/api/admin/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newDeviceName.trim() }),
    });
    const data = await res.json();
    if (res.ok) {
      setCreatedDeviceToken(data.deviceToken);
      setCopiedDeviceToken(false);
      setNewDeviceName("");
      await loadOverview();
      if (data.device?.id) {
        void startDevicePairing(data.device.id);
      }
    } else {
      setStatusMsg(data.error ?? "Failed to create device");
    }
  }

  async function startDevicePairing(deviceId: string) {
    setPairingLoadingId(deviceId);
    try {
      const res = await fetch(`/api/admin/devices/${deviceId}/pair-code`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error ?? "Failed to generate pairing code");
        return;
      }
      const payload = JSON.stringify({
        v: 1,
        hubUrl: apiOrigin,
        deviceName: data.device.name,
        pairingCode: data.pairingCode,
      });
      const qrDataUrl = await QRCode.toDataURL(payload, {
        width: 200,
        margin: 2,
        errorCorrectionLevel: "M",
      });
      setPairingSession({
        deviceId: data.device.id,
        deviceName: data.device.name,
        expiresAt: data.expiresAt,
        qrDataUrl,
      });
    } catch {
      setStatusMsg("Could not generate pairing QR.");
    } finally {
      setPairingLoadingId(null);
    }
  }

  async function uploadApk(e: React.FormEvent) {
    e.preventDefault();
    if (!apkFile) {
      setApkStatus("Select an .apk file first.");
      return;
    }
    setApkUploading(true);
    setApkStatus("Uploading APK to Vercel Blob...");
    try {
      const blob = await upload(apkFile.name, apkFile, {
        access: "public",
        handleUploadUrl: "/api/admin/apk/upload",
      });
      const recRes = await fetch("/api/admin/apk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          versionName: apkVersion.trim() || "0.1.0",
          fileName: apkFile.name,
          blobUrl: blob.url,
          sizeBytes: apkFile.size,
        }),
      });
      if (!recRes.ok) {
        const err = await recRes.json();
        setApkStatus(err.error ?? "Upload succeeded, but saving metadata failed.");
        return;
      }
      setApkFile(null);
      setApkStatus("APK uploaded and published.");
      await loadOverview();
    } catch (err) {
      setApkStatus(err instanceof Error ? err.message : "APK upload failed.");
    } finally {
      setApkUploading(false);
    }
  }

  async function sendTestSms(e: React.FormEvent) {
    e.preventDefault();
    setTestResult("Sending...");
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${testApiKey.trim()}`,
      },
      body: JSON.stringify({
        to: testTo.trim(),
        body: testBody,
        priority: testPriority,
          ...(testIdempotencyKey.trim() ? { idempotencyKey: testIdempotencyKey.trim() } : {}),
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setTestResult(`Queued ${data.job.id} (FCM push sent: ${data.push?.sent ?? 0})`);
      if (unlocked) await loadOverview();
    } else {
      setTestResult(`Error ${res.status}: ${data.error ?? "Failed"}`);
    }
  }

  async function sendDirectSms(e: React.FormEvent) {
    e.preventDefault();
    if (!directProjectId) {
      setDirectNote("Select a project first.");
      return;
    }
    setDirectSending(true);
    setDirectJob(null);
    setDirectStatuses([]);
    setDirectNote("Creating test job…");
    try {
      const res = await fetch("/api/admin/test-sms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: directProjectId,
          ...(directDeviceId ? { deviceId: directDeviceId } : {}),
          to: directTo.trim(),
          body: directBody,
          priority: directPriority,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDirectNote(data.error ?? `Send failed (${res.status})`);
        return;
      }
      setDirectJob(data.job);
      setDirectStatuses([data.job.status]);
      setDirectNote(`Watching job · latest status ${data.job.status}`);
    } catch {
      setDirectNote("Request failed. Check the Hub connection and try again.");
    } finally {
      setDirectSending(false);
    }
  }

  const apiCurlSnippet = [
    `curl -X POST '${apiOrigin}/api/messages' \\`,
    "  -H 'Authorization: Bearer sms_live_YOUR_PROJECT_KEY' \\",
    "  -H 'Content-Type: application/json' \\",
    `  -d '{"to":"+15551234567","body":"Your verification code is 123456","priority":"OTP","idempotencyKey":"otp-user-123"}'`,
  ].join("\n");

  async function copyApiSnippet() {
    try {
      await navigator.clipboard.writeText(apiCurlSnippet);
      setSnippetCopied(true);
      setTimeout(() => setSnippetCopied(false), 2000);
    } catch {
      setSnippetCopied(false);
    }
  }

  const primaryDevice = devices[0] ?? null;
  const primaryPresence = getDevicePresence(primaryDevice);
  const onlineDevicesCount = devices.filter((d) => getDevicePresence(d).state === "online").length;

  const usedWindow = primaryDevice?.used_in_window ?? 0;
  const maxWindow = primaryDevice?.max_per_window ?? 25;
  const remainingWindow = Math.max(0, maxWindow - usedWindow);
  const usedPct = Math.min(100, Math.round((usedWindow / Math.max(1, maxWindow)) * 100));

  const sentCount = jobSummary.sent;
  const queuedCount = jobSummary.queued;
  const failedCount = jobSummary.failed;

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      if (statusFilter !== "ALL" && j.status !== statusFilter) return false;
      if (!q) return true;
      return (
        j.to_number.toLowerCase().includes(q) ||
        j.id.toLowerCase().includes(q) ||
        j.project_name.toLowerCase().includes(q)
      );
    });
  }, [jobs, search, statusFilter]);

  const { chartPoints, maxChartCount, hasChartTraffic } = useMemo(() => {
    const countMap = new Map(dailyCounts.map((r) => [r.day, r.count]));
    const days: { key: string; label: string }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      days.push({ key, label });
    }
    const counts = days.map((day) => countMap.get(day.key) ?? 0);
    const total = counts.reduce((acc, n) => acc + n, 0);
    const maxVal = Math.max(4, ...counts);
    const points = days.map((day, idx) => ({
      label: day.label,
      count: counts[idx],
      x: Math.round((idx / 6) * 620) + 46,
      y: Math.round(152 - (counts[idx] / maxVal) * 130),
    }));
    return { chartPoints: points, maxChartCount: maxVal, hasChartTraffic: total > 0 };
  }, [dailyCounts]);

  const linePath = chartPoints.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
  const areaPath = `${linePath} L${chartPoints[chartPoints.length - 1]?.x ?? 666} 156 L${chartPoints[0]?.x ?? 46} 156 Z`;

  function statusClass(status: string) {
    if (status === "FAILED" || status === "EXPIRED") return "pill failed";
    if (status === "QUEUED" || status === "CLAIMED") return "pill pending";
    return "pill";
  }

  if (authChecking) {
    return (
      <main className="auth-screen">
        <div className="auth-card">
          <div className="logo">
            <IconSend width={18} height={18} />
          </div>
          <h1>SMS Gateway</h1>
          <p>Checking session…</p>
        </div>
      </main>
    );
  }

  if (!unlocked) {
    return (
      <main className="auth-screen">
        <div className="auth-card">
          <div className="logo">
            <IconSend width={18} height={18} />
          </div>
          <h1>SMS Gateway</h1>
          <p>
            {oidcConfigured
              ? "Sign in with an allowlisted Google account to manage devices, API keys, and SMS queues."
              : "Google OIDC is not configured on this server."}
          </p>
          {statusMsg && (
            <div className="banner" style={{ width: "100%", marginBottom: 0 }}>
              {statusMsg}
            </div>
          )}
          {oidcConfigured && (
            <a
              className="btn primary"
              href="/api/auth/login"
              style={{ width: "100%", textDecoration: "none", marginTop: "4px" }}
            >
              Sign in with Google
            </a>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="shell">
      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            <div className="brand-inline">
              <div className="logo">
                <IconSend width={16} height={16} />
              </div>
              <strong>SMS Gateway</strong>
            </div>

            <nav className="nav" aria-label="Console sections">
              <button className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}>
                <IconHome />
                Overview
              </button>
              <button className={tab === "messages" ? "active" : ""} onClick={() => setTab("messages")}>
                <IconMessage />
                Messages
              </button>
              <button className={tab === "devices" ? "active" : ""} onClick={() => setTab("devices")}>
                <IconPhone />
                Devices
              </button>
              <button className={tab === "api" ? "active" : ""} onClick={() => setTab("api")}>
                <IconCode />
                API integration
              </button>
            </nav>
          </div>

          <div className="auth-group">
            <div className="connection">
              <IconDatabase width={15} height={15} />
              <span className={healthOk === false ? "red-dot" : healthOk ? "green-dot" : "amber-dot"} />
              {healthOk === null ? "Checking DB..." : healthOk ? "DB connected" : "DB offline"}
            </div>

            {unlocked ? (
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                {adminEmail && <span className="sub">{adminEmail}</span>}
                <button className="btn" type="button" onClick={() => void loadOverview()}>
                  Refresh
                </button>
                <button className="btn" type="button" onClick={() => void signOut()}>
                  Sign out
                </button>
              </div>
            ) : (
              <a className="btn primary" href="/api/auth/login" style={{ textDecoration: "none" }}>
                Sign in with Google
              </a>
            )}
          </div>
        </header>

        <div className="content">
          {statusMsg && <div className="banner">{statusMsg}</div>}

          {!unlocked ? (
            <div className="status-strip">
              <div className="status-strip-main">
                <span className="amber-dot" />
                <div>
                  <h2>SMS Gateway Console Locked</h2>
                  <p>
                    {oidcConfigured
                      ? "Sign in with an allowlisted Google account to inspect devices, quotas, and live SMS traffic."
                      : "Google OIDC is not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ADMIN_ALLOWED_EMAILS, and SESSION_SECRET on Vercel."}
                  </p>
                </div>
              </div>
              {oidcConfigured && (
                <a className="btn primary" href="/api/auth/login" style={{ textDecoration: "none" }}>
                  Sign in with Google
                </a>
              )}
            </div>
          ) : (
            <>
              {tab === "overview" && (
                <>
                  <div className="headingrow">
                    <div>
                      <div className="eyebrow">Live Workspace</div>
                      <h1 className="h1">Gateway Overview</h1>
                      <div className="sub">Real-time status across your Android device and Postgres queue.</div>
                    </div>
                    <button className="btn primary" onClick={() => setTab("messages")}>
                      <IconPlus /> New message
                    </button>
                  </div>

                  <div className="status-strip">
                    <div className="status-strip-main">
                      <span className={primaryPresence.dotClass} />
                      <div>
                        <h2>
                          {primaryDevice
                            ? `${primaryDevice.name} · ${primaryPresence.label}`
                            : "No Android device registered"}
                        </h2>
                        <p>
                          {primaryDevice?.last_seen_at
                            ? `Last seen ${new Date(primaryDevice.last_seen_at).toLocaleString()} · ${primaryDevice.has_fcm ? "FCM Push" : "Polling"}`
                            : "Device has not checked in yet"}
                        </p>
                      </div>
                    </div>
                    <div className="status-strip-meta">
                      <strong>
                        {onlineDevicesCount} / {devices.length} online
                      </strong>
                      <span>{projects.length} project(s) configured</span>
                    </div>
                  </div>

                  <div className="stats">
                    <div className="stat">
                      <div className="stathead">
                        Total jobs
                        <span className="statico">
                          <IconActivity width={15} height={15} />
                        </span>
                      </div>
                      <div className="value">{jobSummary.total}</div>
                    </div>
                    <div className="stat">
                      <div className="stathead">
                        Sent / Delivered
                        <span className="statico">
                          <IconCheck width={14} height={14} />
                        </span>
                      </div>
                      <div className="value">{sentCount}</div>
                    </div>
                    <div className="stat">
                      <div className="stathead">
                        Queued / Claimed
                        <span className="statico">
                          <IconClock width={14} height={14} />
                        </span>
                      </div>
                      <div className="value">{queuedCount}</div>
                    </div>
                    <div className="stat">
                      <div className="stathead">
                        Failed / Expired
                        <span className="statico">
                          <IconAlert width={14} height={14} />
                        </span>
                      </div>
                      <div className="value">{failedCount}</div>
                    </div>
                  </div>

                  <div className="grid">
                    <section className="panel">
                      <div className="panelhead">
                        <h3>7-day message activity (UTC)</h3>
                        <span className="sub">All jobs in Postgres</span>
                      </div>
                      {!hasChartTraffic ? (
                        <div className="chart-empty">No SMS jobs recorded in the last 7 days.</div>
                      ) : (
                        <svg viewBox="0 0 700 185" style={{ width: "100%", height: 185 }}>
                          <defs>
                            <linearGradient id="areaGrad" x1="0" x2="0" y1="0" y2="1">
                              <stop offset="0%" stopColor="#087e78" stopOpacity="0.22" />
                              <stop offset="100%" stopColor="#087e78" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          {[0, 0.5, 1].map((ratio) => {
                            const y = Math.round(152 - ratio * 130);
                            const label = Math.round(ratio * maxChartCount);
                            return (
                              <g key={ratio}>
                                <line
                                  x1="40"
                                  y1={y}
                                  x2="680"
                                  y2={y}
                                  stroke="var(--border)"
                                  strokeDasharray="4 4"
                                />
                                <text x="32" y={y + 4} textAnchor="end" fontSize="10" fill="var(--muted)">
                                  {label}
                                </text>
                              </g>
                            );
                          })}
                          <path d={areaPath} fill="url(#areaGrad)" />
                          <path d={linePath} fill="none" stroke="var(--teal)" strokeWidth="2.5" strokeLinecap="round" />
                          {chartPoints.map((p) => (
                            <g key={p.label}>
                              <circle cx={p.x} cy={p.y} r="4" fill="var(--teal)" />
                              <text x={p.x} y="180" textAnchor="middle" fontSize="10" fill="var(--muted)">
                                {p.label}
                              </text>
                            </g>
                          ))}
                        </svg>
                      )}
                    </section>

                    <section className="panel">
                      <div className="panelhead">
                        <h3>Message capacity</h3>
                        <span className="sub">30-minute window</span>
                      </div>
                      <div className="usage">
                        <div
                          className="ring"
                          style={{
                            background: `conic-gradient(var(--teal) 0 ${usedPct}%, var(--surface-alt) ${usedPct}% 100%)`,
                          }}
                        >
                          <span>{usedPct}%</span>
                        </div>
                        <div>
                          <strong>
                            {usedWindow} of {maxWindow} used
                          </strong>
                          <div className="sub">{remainingWindow} messages remaining</div>
                        </div>
                      </div>
                      <div className="cap-bar" aria-label="Window capacity usage">
                        <span style={{ width: `${usedPct}%` }} />
                      </div>
                      <div className="divider" />
                      <div className="kv">
                        <span>OTP reserve</span>
                        <strong>5 messages</strong>
                      </div>
                      <div className="kv">
                        <span>Wakeup mode</span>
                        <strong>{primaryDevice?.has_fcm ? "FCM High-Priority" : "WorkManager Poll"}</strong>
                      </div>
                    </section>
                  </div>
                </>
              )}

              {(tab === "overview" || tab === "messages") && (
                <>
                  {tab === "messages" && (
                    <>
                    <div className="headingrow">
                      <div>
                        <div className="eyebrow">Testing</div>
                        <h1 className="h1">Send messages</h1>
                        <div className="sub">Try the Hub directly or simulate a project API request.</div>
                      </div>
                    </div>
                    <section className="grid-actions">
                      <form className="panel stack" onSubmit={sendDirectSms}>
                        <div className="test-mode-heading">
                          <span className="test-mode-icon"><IconSend width={16} height={16} /></span>
                          <div><h3>Direct Send</h3><p className="sub">Admin test · no project API key needed</p></div>
                        </div>
                        <div>
                          <label htmlFor="direct-project" className="field-label">Project</label>
                          <select id="direct-project" className="select" style={{ width: "100%" }} value={directProjectId} onChange={(e) => setDirectProjectId(e.target.value)} required>
                            <option value="">Select a project</option>
                            {projects.filter((project) => project.is_active).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="direct-device" className="field-label">Target device <span className="sub">(optional)</span></label>
                          <select id="direct-device" className="select" style={{ width: "100%" }} value={directDeviceId} onChange={(e) => setDirectDeviceId(e.target.value)}>
                            <option value="">Any available device</option>
                            {devices.filter((device) => device.is_active).map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="direct-recipient" className="field-label">Recipient</label>
                          <input id="direct-recipient" className="input" style={{ width: "100%" }} placeholder="+15551234567" value={directTo} onChange={(e) => setDirectTo(e.target.value)} required />
                        </div>
                        <div className="form-row">
                          <div style={{ flex: 1 }}>
                            <label htmlFor="direct-priority" className="field-label">Priority</label>
                            <select id="direct-priority" className="select" style={{ width: "100%" }} value={directPriority} onChange={(e) => setDirectPriority(e.target.value as "OTP" | "BATCH")}><option value="OTP">OTP</option><option value="BATCH">BATCH</option></select>
                          </div>
                          <div className="sample-action">
                            <span className="field-label">Quick fill</span>
                            <button type="button" className="btn" onClick={() => { setDirectPriority("OTP"); setDirectBody("Your verification code is 123456. It expires in 5 minutes."); }}>Sample OTP</button>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="direct-body" className="field-label">Message body</label>
                          <textarea id="direct-body" className="input textarea" placeholder="Write the message to send" value={directBody} onChange={(e) => setDirectBody(e.target.value)} required />
                        </div>
                        <button className="btn primary" type="submit" disabled={directSending || !projects.some((project) => project.is_active)}>
                          <IconSend width={14} height={14} /> {directSending ? "Queueing…" : "Send test SMS"}
                        </button>
                        <p className="test-disclaimer">This queues a real SMS and uses the selected project’s daily quota.</p>
                        {!projects.some((project) => project.is_active) && <p className="test-disclaimer">Create an active project in API Integration to use Direct Send.</p>}
                        {directJob && <div className="job-watch" aria-live="polite"><div className="status-history">{directStatuses.map((status, index) => <span key={`${status}-${index}`} className={statusClass(status)}>{status}</span>)}</div><code>{directJob.id}</code><small>{directNote}</small></div>}
                        {!directJob && directNote && <div className="sub" aria-live="polite">{directNote}</div>}
                      </form>

                      <form className="panel stack" onSubmit={sendTestSms}>
                        <div className="test-mode-heading">
                          <span className="test-mode-icon"><IconCode width={16} height={16} /></span>
                          <div><h3>API Test</h3><p className="sub">Simulate an external backend request</p></div>
                        </div>
                        <div>
                          <label htmlFor="test-api-key" className="field-label">Project API Key</label>
                          <input id="test-api-key" className="input" style={{ width: "100%" }} placeholder="sms_live_..." value={testApiKey} onChange={(e) => setTestApiKey(e.target.value)} required />
                        </div>
                        <div className="form-row">
                          <div style={{ flex: 1 }}>
                            <label htmlFor="test-recipient" className="field-label">Recipient</label>
                            <input id="test-recipient" className="input" style={{ width: "100%" }} placeholder="+15551234567" value={testTo} onChange={(e) => setTestTo(e.target.value)} required />
                          </div>
                          <div>
                            <label htmlFor="test-priority" className="field-label">Priority</label>
                            <select id="test-priority" className="select" style={{ width: "100%" }} value={testPriority} onChange={(e) => setTestPriority(e.target.value as "OTP" | "BATCH")}><option value="OTP">OTP</option><option value="BATCH">BATCH</option></select>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="test-body" className="field-label">Message body</label>
                          <textarea id="test-body" className="input textarea" placeholder="Your verification code is 123456" value={testBody} onChange={(e) => setTestBody(e.target.value)} required />
                        </div>
                        <div>
                          <label htmlFor="test-idempotency" className="field-label">Idempotency key <span className="sub">(optional)</span></label>
                          <input id="test-idempotency" className="input" style={{ width: "100%" }} placeholder="otp-user-123" value={testIdempotencyKey} onChange={(e) => setTestIdempotencyKey(e.target.value)} />
                        </div>
                        <button className="btn primary" type="submit" disabled={!testApiKey.trim()}><IconSend width={14} height={14} /> Send API test</button>
                        {testResult && <div className="api-test-result" aria-live="polite">{testResult}</div>}
                      </form>
                    </section>
                    </>
                  )}

                  <section className="panel">
                    <div className="panelhead">
                      <h3>Recent messages</h3>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                        <label htmlFor="jobs-search" className="sr-only">
                          Search messages
                        </label>
                        <input
                          id="jobs-search"
                          className="input"
                          placeholder="Search number or ID"
                          value={search}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSearch(val);
                            void loadOverview(1, statusFilter, val);
                          }}
                        />
                        <label htmlFor="jobs-status-filter" className="sr-only">
                          Filter by status
                        </label>
                        <select
                          id="jobs-status-filter"
                          className="select"
                          value={statusFilter}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStatusFilter(val);
                            void loadOverview(1, val, search);
                          }}
                        >
                          <option value="ALL">All statuses</option>
                          <option value="QUEUED">Queued</option>
                          <option value="CLAIMED">Claimed</option>
                          <option value="SENT">Sent</option>
                          <option value="DELIVERED">Delivered</option>
                          <option value="FAILED">Failed</option>
                          <option value="EXPIRED">Expired</option>
                        </select>
                      </div>
                    </div>
                    <div tabIndex={0} role="region" aria-label="Recent SMS jobs" className="table-wrapper">
                      <table>
                        <thead>
                          <tr>
                            <th>Recipient</th>
                            <th>Project</th>
                            <th>Priority</th>
                            <th>Status</th>
                            <th>Attempts</th>
                            <th>Error</th>
                            <th>Created</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredJobs.map((j) => (
                            <tr key={j.id}>
                              <th>{j.to_number}</th>
                              <td data-label="Project">{j.project_name}</td>
                              <td data-label="Priority">{j.priority_label}</td>
                              <td data-label="Status">
                                <span className={statusClass(j.status)}>{j.status}</span>
                              </td>
                              <td data-label="Attempts">{j.attempts}</td>
                              <td data-label="Error">{j.error_message ?? "-"}</td>
                              <td data-label="Created">{new Date(j.created_at).toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {pagination.totalPages > 1 && (
                      <div className="pagination">
                        <span>
                          Page {pagination.page} of {pagination.totalPages} ({pagination.totalJobs} jobs)
                        </span>
                        <div className="pagination-controls">
                          <button
                            type="button"
                            className="btn"
                            disabled={pagination.page <= 1}
                            onClick={() => void loadOverview(pagination.page - 1)}
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            className="btn"
                            disabled={pagination.page >= pagination.totalPages}
                            onClick={() => void loadOverview(pagination.page + 1)}
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                </>
              )}

              {tab === "devices" && (
                <>
                  <section className="grid-actions">
                    <form className="panel stack" onSubmit={createDevice}>
                      <h3>Register New Android Device</h3>
                      <div>
                        <label htmlFor="new-device-name" className="field-label">
                          Device Name
                        </label>
                        <input
                          id="new-device-name"
                          className="input"
                          style={{ width: "100%" }}
                          placeholder="e.g. Backup Pixel"
                          value={newDeviceName}
                          onChange={(e) => setNewDeviceName(e.target.value)}
                        />
                      </div>
                      <button className="btn primary" type="submit">
                        <IconPlus /> Create Device Token
                      </button>
                      {createdDeviceToken && (
                        <div className="secret-box">
                          <div>Save Device Token (shown once):</div>
                          <div style={{ margin: "6px 0" }}>{createdDeviceToken}</div>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => void copySecret(createdDeviceToken, "device")}
                          >
                            {copiedDeviceToken ? "Copied!" : "Copy Device Token"}
                          </button>
                        </div>
                      )}
                    </form>

                    <form className="panel stack" onSubmit={uploadApk}>
                      <h3>Android APK Release</h3>
                      {latestApk ? (
                        <div className="stack" style={{ gap: "6px" }}>
                          <div className="sub">
                            Latest: <strong>v{latestApk.version_name}</strong> ({latestApk.file_name} ·{" "}
                            {(Number(latestApk.size_bytes) / (1024 * 1024)).toFixed(1)} MB)
                          </div>
                          <a
                            className="btn"
                            href={latestApk.blob_url}
                            download={latestApk.file_name}
                            style={{ textDecoration: "none", width: "fit-content" }}
                          >
                            Download APK
                          </a>
                        </div>
                      ) : (
                        <div className="sub">No APK uploaded yet.</div>
                      )}
                      <div className="divider" />
                      <div className="form-row">
                        <div>
                          <label htmlFor="apk-version" className="field-label">
                            Version
                          </label>
                          <input
                            id="apk-version"
                            className="input"
                            style={{ width: "100px" }}
                            placeholder="0.1.1"
                            value={apkVersion}
                            onChange={(e) => setApkVersion(e.target.value)}
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <label htmlFor="apk-file" className="field-label">
                            Release APK (.apk)
                          </label>
                          <input
                            id="apk-file"
                            className="input"
                            type="file"
                            accept=".apk,application/vnd.android.package-archive"
                            style={{ width: "100%", paddingTop: "7px" }}
                            onChange={(e) => setApkFile(e.target.files?.[0] ?? null)}
                          />
                        </div>
                      </div>
                      <button className="btn primary" type="submit" disabled={apkUploading || !apkFile}>
                        {apkUploading ? "Uploading..." : "Upload APK"}
                      </button>
                      {apkStatus && <div className="sub">{apkStatus}</div>}
                    </form>
                  </section>

                  {pairingSession && (
                    <section className="panel qr-panel" aria-live="polite">
                      <div className="qr-frame">
                        <img
                          src={pairingSession.qrDataUrl}
                          alt={`Pairing QR code for ${pairingSession.deviceName}`}
                          width={200}
                          height={200}
                        />
                      </div>
                      <div className="qr-meta">
                        <h3 style={{ margin: 0 }}>Pair phone: {pairingSession.deviceName}</h3>
                        <div className="sub">
                          Destination Hub: <strong>{apiOrigin}</strong>
                        </div>
                        <div className="sub">
                          {pairingSecondsLeft > 0 ? (
                            <>
                              Single-use code expires in{" "}
                              <strong>
                                {Math.floor(pairingSecondsLeft / 60)}:
                                {String(pairingSecondsLeft % 60).padStart(2, "0")}
                              </strong>
                            </>
                          ) : (
                            <span style={{ color: "light-dark(#b83c38, #f87171)", fontWeight: 600 }}>
                              Pairing code expired — generate a new code.
                            </span>
                          )}
                        </div>
                        <div className="sub">
                          Open the Android app → <strong>Connect</strong> → <strong>Scan Pairing QR</strong>.
                        </div>
                        <div style={{ display: "flex", gap: "8px", marginTop: "4px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn primary"
                            disabled={pairingLoadingId === pairingSession.deviceId}
                            onClick={() => void startDevicePairing(pairingSession.deviceId)}
                          >
                            {pairingLoadingId === pairingSession.deviceId
                              ? "Generating..."
                              : "Generate new code"}
                          </button>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setPairingSession(null)}
                          >
                            Hide QR
                          </button>
                        </div>
                      </div>
                    </section>
                  )}

                  <section className="panel">
                    <div className="panelhead">
                      <h3>Connected Devices</h3>
                    </div>
                    <div tabIndex={0} role="region" aria-label="Devices" className="table-wrapper">
                      <table>
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Presence</th>
                            <th>Token</th>
                            <th>SIM</th>
                            <th>Window Usage</th>
                            <th>Wakeup</th>
                            <th>Last Seen</th>
                            <th>Pair</th>
                          </tr>
                        </thead>
                        <tbody>
                          {devices.map((d) => {
                            const presence = getDevicePresence(d);
                            return (
                              <tr key={d.id}>
                                <th>{d.name}</th>
                                <td data-label="Presence">
                                  <span className={presence.pillClass}>{presence.label}</span>
                                </td>
                                <td data-label="Token"><code>{d.device_token_prefix}...</code></td>
                                <td data-label="SIM">{d.sim_slot ?? "Default"}</td>
                                <td data-label="Window Usage">{d.used_in_window} / {d.max_per_window}</td>
                                <td data-label="Wakeup">
                                  <span className={`pill ${d.has_fcm ? "" : "pending"}`}>
                                    {d.has_fcm ? "FCM Push" : "Polling"}
                                  </span>
                                </td>
                                <td data-label="Last Seen">
                                  {d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : "Never"}
                                </td>
                                <td data-label="Pair">
                                  <button
                                    type="button"
                                    className="btn"
                                    disabled={pairingLoadingId === d.id}
                                    onClick={() => void startDevicePairing(d.id)}
                                  >
                                    {pairingLoadingId === d.id ? "..." : "Pair phone"}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}

              {tab === "api" && (
                <>
                  <section className="panel api-snippet-panel">
                    <div className="panelhead">
                      <div><h3>Send from your backend</h3><p className="sub">Copy this starter request and replace the key, recipient, and idempotency key.</p></div>
                      <button className="btn" type="button" onClick={() => void copyApiSnippet()}>{snippetCopied ? "Copied!" : "Copy curl"}</button>
                    </div>
                    <pre className="code-snippet"><code>{apiCurlSnippet}</code></pre>
                    <div className="snippet-footnote">Endpoint <code>{apiOrigin}/api/messages</code> · Bearer project key · JSON</div>
                  </section>

                  <section className="grid-actions">
                    <form className="panel stack" onSubmit={createProject}>
                      <h3>Create Project API Key</h3>
                      <div>
                        <label htmlFor="new-project-name" className="field-label">
                          Project Name
                        </label>
                        <input
                          id="new-project-name"
                          className="input"
                          style={{ width: "100%" }}
                          placeholder="e.g. Auth Service"
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                        />
                      </div>
                      <button className="btn primary" type="submit">
                        <IconPlus /> Create API Key
                      </button>
                      {createdApiKey && (
                        <div className="secret-box">
                          <div>Save API Key (shown once):</div>
                          <div style={{ margin: "6px 0" }}>{createdApiKey}</div>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => void copySecret(createdApiKey, "api")}
                          >
                            {copiedApiKey ? "Copied!" : "Copy API Key"}
                          </button>
                        </div>
                      )}
                    </form>
                  </section>

                  <section className="panel">
                    <div className="panelhead">
                      <h3>Projects</h3>
                    </div>
                    <div tabIndex={0} role="region" aria-label="Projects" className="table-wrapper">
                      <table>
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>API Key Prefix</th>
                            <th>Daily Quota</th>
                          </tr>
                        </thead>
                        <tbody>
                          {projects.map((p) => (
                            <tr key={p.id}>
                              <th>{p.name}</th>
                              <td data-label="API Key Prefix"><code>{p.api_key_prefix}...</code></td>
                              <td data-label="Daily Quota">{p.daily_quota}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
