"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";

type GstMode = "intra" | "inter";
type RoundOff = "yes" | "no";

type LineItem = {
  id: string;
  service: string;
  hsn: string;
  quantity: number;
  rate: number;
  discountPercent: number;
};

type Client = {
  name: string;
  address: string;
  gstin: string;
  email: string;
};

type Company = {
  address: string;
  gstin: string;
  email: string;
  phone: string;
  bank: string;
};

type SavedInvoice = {
  invoiceNumber: string;
  invoiceDate: string;
  company: Company;
  client: Client;
  gstRate: number;
  gstMode: GstMode;
  roundOff: RoundOff;
  notes: string;
  items: LineItem[];
};

const logoUrl = "https://i.ibb.co/tTXbQsn8/Screenshot-2026-06-16-112853.png";
const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function formatCurrency(amount: number) {
  return currencyFormatter.format(Number(amount) || 0);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function createItem(): LineItem {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `item-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    service: "",
    hsn: "",
    quantity: 1,
    rate: 0,
    discountPercent: 0,
  };
}

function cleanGstin(value: string) {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 15);
}

function getFiscalYear(dateValue: string) {
  const date = dateValue ? new Date(dateValue) : new Date();
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function storageGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;

  try {
    return (JSON.parse(localStorage.getItem(key) || "null") as T) || fallback;
  } catch {
    return fallback;
  }
}

function storageSet<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
}

function numberToIndianWords(value: number) {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  function belowHundred(number: number) {
    if (number < 20) return ones[number];
    return `${tens[Math.floor(number / 10)]} ${ones[number % 10]}`.trim();
  }

  function belowThousand(number: number) {
    const hundred = Math.floor(number / 100);
    const rest = number % 100;
    return `${hundred ? `${ones[hundred]} Hundred` : ""} ${rest ? belowHundred(rest) : ""}`.trim();
  }

  let amount = Math.round(value);
  if (!amount) return "Rupees Zero Only";

  const crore = Math.floor(amount / 10000000);
  amount %= 10000000;
  const lakh = Math.floor(amount / 100000);
  amount %= 100000;
  const thousand = Math.floor(amount / 1000);
  amount %= 1000;

  const parts = [];
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} Thousand`);
  if (amount) parts.push(belowThousand(amount));

  return `Rupees ${parts.join(" ")} Only`;
}

export function InvoiceApp() {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const pdfRef = useRef<HTMLDivElement>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authError, setAuthError] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [isReady, setIsReady] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [company, setCompany] = useState<Company>({
    address: "",
    gstin: "",
    email: "",
    phone: "",
    bank: "",
  });
  const [client, setClient] = useState<Client>({
    name: "",
    address: "",
    gstin: "",
    email: "",
  });
  const [clients, setClients] = useState<Client[]>([]);
  const [items, setItems] = useState<LineItem[]>([]);
  const [gstRate, setGstRate] = useState(18);
  const [gstMode, setGstMode] = useState<GstMode>("intra");
  const [roundOff, setRoundOff] = useState<RoundOff>("yes");
  const [notes, setNotes] = useState("");
  const storagePrefix = user ? `aakar:${user.id}` : "aakar:guest";
  const companyKey = `${storagePrefix}:company`;
  const clientsKey = `${storagePrefix}:clients`;
  const sequenceKey = `${storagePrefix}:sequence`;

  const computedItems = useMemo(
    () =>
      items.map((item, index) => {
        const gross = item.quantity * item.rate;
        const discount = gross * (item.discountPercent / 100);
        const taxable = Math.max(gross - discount, 0);
        const gstAmount = taxable * (gstRate / 100);
        return {
          ...item,
          number: index + 1,
          gross,
          discount,
          taxable,
          gstAmount,
          total: taxable + gstAmount,
        };
      }),
    [items, gstRate],
  );

  const summary = useMemo(() => {
    const subtotal = computedItems.reduce((sum, item) => sum + item.gross, 0);
    const discount = computedItems.reduce((sum, item) => sum + item.discount, 0);
    const taxable = computedItems.reduce((sum, item) => sum + item.taxable, 0);
    const gstAmount = computedItems.reduce((sum, item) => sum + item.gstAmount, 0);
    const cgst = gstMode === "intra" ? gstAmount / 2 : 0;
    const sgst = gstMode === "intra" ? gstAmount / 2 : 0;
    const igst = gstMode === "inter" ? gstAmount : 0;
    const beforeRoundOff = taxable + gstAmount;
    const grandTotal = roundOff === "yes" ? Math.round(beforeRoundOff) : beforeRoundOff;
    return {
      subtotal,
      discount,
      taxable,
      gstAmount,
      cgst,
      sgst,
      igst,
      roundOffAmount: grandTotal - beforeRoundOff,
      grandTotal,
    };
  }, [computedItems, gstMode, roundOff]);

  useEffect(() => {
    setIsReady(true);
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setAuthMode("login");
        setAuthMessage("Set a new password to finish recovering your account.");
        setAuthError(false);
      }
      setUser(session?.user ?? null);
    });

    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!user) return;

    setCompany(storageGet<Company>(companyKey, company));
    setClients(storageGet<Client[]>(clientsKey, []));
    setInvoiceDate(todayIso());
    setInvoiceNumber(generateInvoiceNumber(todayIso()));
    setItems((current) => current.length ? current : [createItem()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  function generateInvoiceNumber(dateValue: string) {
    const fiscalYear = getFiscalYear(dateValue);
    const sequences = storageGet<Record<string, number>>(sequenceKey, {});
    const nextNumber = sequences[fiscalYear] || 1;
    return `INV-${fiscalYear}-${String(nextNumber).padStart(3, "0")}`;
  }

  function incrementInvoiceSequence(dateValue: string) {
    const fiscalYear = getFiscalYear(dateValue);
    const sequences = storageGet<Record<string, number>>(sequenceKey, {});
    sequences[fiscalYear] = (sequences[fiscalYear] || 1) + 1;
    storageSet(sequenceKey, sequences);
  }

  async function login() {
    setAuthLoading(true);
    setAuthMessage("");
    setAuthError(false);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: authEmail.trim(),
        password: authPassword,
      });

      if (error) {
        setAuthError(true);
        setAuthMessage(getFriendlyAuthError(error.message, "Login failed."));
        return;
      }

      setAuthMessage("Login successful. Redirecting to your invoice dashboard...");
    } finally {
      setAuthLoading(false);
    }
  }

  async function register() {
    setAuthLoading(true);
    setAuthMessage("");
    setAuthError(false);

    try {
      const { data, error } = await supabase.auth.signUp({
        email: authEmail.trim(),
        password: authPassword,
      });

      if (error) {
        setAuthError(true);
        setAuthMessage(getFriendlyAuthError(error.message, "Account creation failed."));
        return;
      }

      if (data.session) {
        setAuthMessage("Account created and logged in.");
        return;
      }

      setAuthMode("login");
      setAuthMessage("Check your email to confirm the account, then log in.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function continueWithGoogle() {
    setGoogleLoading(true);
    setAuthMessage("");
    setAuthError(false);

    try {
      const redirectTo = typeof window !== "undefined" ? window.location.origin : undefined;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
        },
      });

      if (error) {
        setAuthError(true);
        setAuthMessage(getFriendlyAuthError(error.message, "Google sign-in failed."));
        return;
      }

      if (data.url) {
        window.location.assign(data.url);
      } else {
        setAuthError(true);
        setAuthMessage("Google sign-in could not start. Please try again.");
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  async function sendPasswordReset() {
    if (!authEmail.trim()) {
      setAuthError(true);
      setAuthMessage("Enter your email first, then click Forgot password.");
      return;
    }

    setAuthLoading(true);
    setAuthMessage("");
    setAuthError(false);

    try {
      const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
      const { error } = await supabase.auth.resetPasswordForEmail(authEmail.trim(), {
        redirectTo,
      });

      if (error) {
        setAuthError(true);
        setAuthMessage(getFriendlyAuthError(error.message, "Password reset failed."));
        return;
      }

      setAuthMessage("Password reset email sent. Open the link and set a new password.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function updatePassword() {
    if (!newPassword || newPassword.length < 6) {
      setAuthError(true);
      setAuthMessage("Password must be at least 6 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setAuthError(true);
      setAuthMessage("Passwords do not match.");
      return;
    }

    setAuthLoading(true);
    setAuthMessage("");
    setAuthError(false);

    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setAuthError(true);
        setAuthMessage(getFriendlyAuthError(error.message, "Could not update password."));
        return;
      }

      setRecoveryMode(false);
      setNewPassword("");
      setConfirmPassword("");
      setAuthMessage("Password updated successfully. You can now use your new password.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    setAuthPassword("");
  }

  function updateItem(id: string, patch: Partial<LineItem>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function validateInvoice() {
    if (!client.name.trim()) {
      alert("Client name is required.");
      return false;
    }
    if (company.gstin && !gstinPattern.test(company.gstin)) {
      alert("Seller GSTIN is invalid.");
      return false;
    }
    if (client.gstin && !gstinPattern.test(client.gstin)) {
      alert("Client GSTIN is invalid.");
      return false;
    }
    if (!computedItems.some((item) => item.service.trim() && item.quantity > 0)) {
      alert("Add at least one valid line item.");
      return false;
    }
    return true;
  }

  function collectInvoice(): SavedInvoice {
    return {
      invoiceNumber,
      invoiceDate,
      company,
      client,
      gstRate,
      gstMode,
      roundOff,
      notes,
      items,
    };
  }

  function saveInvoice(advanceSequence = false) {
    if (!validateInvoice()) return false;
    if (advanceSequence) incrementInvoiceSequence(invoiceDate);
    return true;
  }

  async function downloadInvoice() {
    if (!saveInvoice(true)) return;
    const [{ jsPDF }, html2canvasModule] = await Promise.all([import("jspdf"), import("html2canvas")]);
    const html2canvas = html2canvasModule.default;

    if (!pdfRef.current) return;

    const canvas = await html2canvas(pdfRef.current, {
      scale: 2,
      useCORS: true,
      backgroundColor: "#ffffff",
    });
    const imageData = canvas.toDataURL("image/png");
    const pdf = new jsPDF("p", "pt", "a4");
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 24;
    const imageWidth = pageWidth - margin * 2;
    const imageHeight = (canvas.height * imageWidth) / canvas.width;
    let remainingHeight = imageHeight;
    let imagePosition = margin;

    pdf.addImage(imageData, "PNG", margin, imagePosition, imageWidth, imageHeight);
    remainingHeight -= pageHeight - margin * 2;

    while (remainingHeight > 0) {
      imagePosition = remainingHeight - imageHeight + margin;
      pdf.addPage();
      pdf.addImage(imageData, "PNG", margin, imagePosition, imageWidth, imageHeight);
      remainingHeight -= pageHeight - margin * 2;
    }

    pdf.save(`${invoiceNumber}.pdf`);
    const newDate = todayIso();
    setInvoiceDate(newDate);
    setInvoiceNumber(generateInvoiceNumber(newDate));
  }

  function suggestGstMode(nextCompanyGstin: string, nextClientGstin: string) {
    if (gstinPattern.test(nextCompanyGstin) && gstinPattern.test(nextClientGstin)) {
      setGstMode(nextCompanyGstin.slice(0, 2) === nextClientGstin.slice(0, 2) ? "intra" : "inter");
    }
  }

  if (!isReady) {
    return (
      <section className="grid min-h-screen place-items-center px-6 py-10">
        <div className="rounded-lg border border-[#d6e2f0] bg-white px-6 py-4 font-bold text-[#0b3f70] shadow-[0_18px_45px_rgba(31,73,125,0.12)]">
          Loading AAKAR invoice app...
        </div>
      </section>
    );
  }

  if (!user || recoveryMode) {
    return (
      <section className="grid min-h-screen place-items-center px-6 py-10">
        <div className="w-full max-w-md rounded-lg border border-[#d6e2f0] bg-white p-8 shadow-[0_18px_45px_rgba(31,73,125,0.12)]">
          <div className="mb-6 flex items-center gap-4">
            <img className="h-16 w-16 rounded-lg border border-[#d6e2f0] object-contain p-1" src={logoUrl} alt="AAKAR solutions logo" />
            <div>
              <div className="text-2xl font-bold text-[#0b3f70]">AAKAR solutions</div>
              <div className="text-sm font-bold uppercase text-[#52637a]">Invoice Login</div>
            </div>
          </div>

          {!recoveryMode ? (
            <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg bg-[#eef4fb] p-1">
              <button
                type="button"
                className={`rounded-md px-3 py-2 text-sm font-bold transition ${authMode === "login" ? "bg-white text-[#0b3f70] shadow-sm" : "text-[#52637a]"}`}
                onClick={() => {
                  setAuthMode("login");
                  setAuthMessage("");
                  setAuthError(false);
                }}
              >
                Login
              </button>
              <button
                type="button"
                className={`rounded-md px-3 py-2 text-sm font-bold transition ${authMode === "register" ? "bg-white text-[#0b3f70] shadow-sm" : "text-[#52637a]"}`}
                onClick={() => {
                  setAuthMode("register");
                  setAuthMessage("");
                  setAuthError(false);
                }}
              >
                Register
              </button>
            </div>
          ) : null}

          {recoveryMode ? (
            <>
              <label className="mb-2 block text-xs font-bold uppercase text-[#52637a]" htmlFor="new-password">New password</label>
              <input
                id="new-password"
                className="mb-4 w-full rounded border border-[#c8d6e6] px-3 py-2"
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
              <label className="mb-2 block text-xs font-bold uppercase text-[#52637a]" htmlFor="confirm-password">Confirm password</label>
              <input
                id="confirm-password"
                className="w-full rounded border border-[#c8d6e6] px-3 py-2"
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void updatePassword();
                  }
                }}
              />

              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  className="rounded bg-[#1769aa] px-4 py-2 font-bold text-white transition hover:bg-[#0b5b98] disabled:cursor-not-allowed disabled:opacity-60"
                  type="button"
                  disabled={authLoading}
                  onClick={updatePassword}
                >
                  {authLoading ? "Updating..." : "Save new password"}
                </button>
                <button
                  className="rounded border border-[#c8d6e6] px-4 py-2 font-bold text-[#33516e] transition hover:bg-[#eef4fb] disabled:cursor-not-allowed disabled:opacity-60"
                  type="button"
                  disabled={authLoading}
                  onClick={() => {
                    setRecoveryMode(false);
                    setAuthMessage("");
                  }}
                >
                  Back to login
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="mb-2 block text-xs font-bold uppercase text-[#52637a]" htmlFor="auth-email">Email</label>
              <input
                id="auth-email"
                className="mb-4 w-full rounded border border-[#c8d6e6] px-3 py-2"
                type="email"
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
              />

              <label className="mb-2 block text-xs font-bold uppercase text-[#52637a]" htmlFor="auth-password">Password</label>
              <input
                id="auth-password"
                className="w-full rounded border border-[#c8d6e6] px-3 py-2"
                type="password"
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void (authMode === "login" ? login() : register());
                  }
                }}
              />

              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  className="text-xs font-bold text-[#1769aa] underline decoration-[#9fc2e3] underline-offset-2 hover:text-[#0b5b98]"
                  onClick={sendPasswordReset}
                  disabled={authLoading || googleLoading}
                >
                  Forgot password?
                </button>
              </div>

              <button
                className="mt-5 flex w-full items-center justify-center gap-3 rounded border border-[#c8d6e6] bg-white px-4 py-2.5 font-bold text-[#33516e] transition hover:bg-[#f6f9fd] disabled:cursor-not-allowed disabled:opacity-60"
                type="button"
                onClick={continueWithGoogle}
                disabled={authLoading || googleLoading}
              >
                {googleLoading ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1769aa] border-t-transparent" />
                    Connecting with Google...
                  </span>
                ) : (
                  <>
                    <GoogleMark />
                    Continue with Google
                  </>
                )}
              </button>

              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  className="rounded bg-[#1769aa] px-4 py-2 font-bold text-white transition hover:bg-[#0b5b98] disabled:cursor-not-allowed disabled:opacity-60"
                  type="button"
                  disabled={authLoading || googleLoading}
                  onClick={authMode === "login" ? login : register}
                >
                  {authLoading ? "Please wait..." : authMode === "login" ? "Login" : "Create account"}
                </button>
                <button
                  className="rounded border border-[#c8d6e6] px-4 py-2 font-bold text-[#33516e] transition hover:bg-[#eef4fb] disabled:cursor-not-allowed disabled:opacity-60"
                  type="button"
                  disabled={authLoading || googleLoading}
                  onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
                >
                  {authMode === "login" ? "Register" : "Back to login"}
                </button>
              </div>
            </>
          )}

          {authMessage ? (
            <p className={`mt-4 text-sm font-bold ${authError ? "text-red-700" : "text-[#52637a]"}`}>{authMessage}</p>
          ) : null}

          <div className="mt-6 border-t border-[#e2eaf3] pt-4 text-center text-xs text-[#52637a]">
            <p>© 2024 AAKAR solutions. All rights reserved.</p>
            <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-2 font-bold">
              <a className="hover:text-[#0b3f70]" href="#">Privacy Policy</a>
              <a className="hover:text-[#0b3f70]" href="#">Terms of Service</a>
              <a className="hover:text-[#0b3f70]" href="#">Help Center</a>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <main className="mx-auto my-8 w-[min(1180px,calc(100%-48px))] border border-[#d6e2f0] bg-white shadow-[0_18px_45px_rgba(31,73,125,0.12)]">
        <header className="flex items-start justify-between gap-8 border-b-4 border-[#1769aa] px-9 py-8">
          <div className="flex items-center gap-4">
            <img className="h-24 w-24 rounded-lg border border-[#d6e2f0] object-contain p-1" src={logoUrl} alt="AAKAR solutions logo" />
            <div>
              <div className="text-2xl font-bold text-[#0b3f70]">AAKAR solutions</div>
              <div className="mt-1 text-sm font-bold uppercase text-[#52637a]">GST Invoice</div>
            </div>
          </div>
          <div className="grid min-w-80 gap-3">
            <Field label="Invoice No.">
              <input className={inputClass} value={invoiceNumber} readOnly />
            </Field>
            <Field label="Invoice Date">
              <input
                className={inputClass}
                type="date"
                value={invoiceDate}
                onChange={(event) => {
                  setInvoiceDate(event.target.value);
                  setInvoiceNumber(generateInvoiceNumber(event.target.value));
                }}
              />
            </Field>
          </div>
        </header>

        <section className={sectionGridClass}>
          <div>
            <SectionTitle>Seller Details</SectionTitle>
            <Field label="Business Name"><input className={inputClass} value="AAKAR solutions" readOnly /></Field>
            <Field label="Address"><textarea className={textareaClass} value={company.address} onChange={(e) => setCompany({ ...company, address: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GSTIN"><input className={inputClass} maxLength={15} value={company.gstin} onChange={(e) => {
                const gstin = cleanGstin(e.target.value);
                setCompany({ ...company, gstin });
                suggestGstMode(gstin, client.gstin);
              }} /></Field>
              <Field label="Email"><input className={inputClass} type="email" value={company.email} onChange={(e) => setCompany({ ...company, email: e.target.value })} /></Field>
            </div>
            <Field label="Phone"><input className={inputClass} value={company.phone} onChange={(e) => setCompany({ ...company, phone: e.target.value })} /></Field>
          </div>

          <div>
            <SectionTitle>Client Details</SectionTitle>
            <Field label="Saved Client">
              <select className={inputClass} onChange={(e) => {
                const selected = clients[Number(e.target.value)];
                if (selected) setClient(selected);
              }}>
                <option value="">Select client</option>
                {clients.map((saved, index) => <option key={saved.name} value={index}>{saved.name}</option>)}
              </select>
            </Field>
            <Field label="Client Name"><input className={inputClass} value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} /></Field>
            <Field label="Address"><textarea className={textareaClass} value={client.address} onChange={(e) => setClient({ ...client, address: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GSTIN"><input className={inputClass} maxLength={15} value={client.gstin} onChange={(e) => {
                const gstin = cleanGstin(e.target.value);
                setClient({ ...client, gstin });
                suggestGstMode(company.gstin, gstin);
              }} /></Field>
              <Field label="Email"><input className={inputClass} type="email" value={client.email} onChange={(e) => setClient({ ...client, email: e.target.value })} /></Field>
            </div>
          </div>
        </section>

        <section className={sectionClass}>
          <SectionTitle>Line Items</SectionTitle>
          <div className="overflow-x-auto">
            <table className="mb-4 w-full table-fixed border-collapse text-sm">
              <thead className="bg-[#1769aa] text-left text-xs uppercase text-white">
                <tr>
                  {["#", "Service / Description", "HSN/SAC", "Qty", "Rate", "Disc %", "Taxable", "GST", "Total", "Action"].map((head) => (
                    <th className="border-b border-[#e2eaf3] p-2" key={head}>{head}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {computedItems.map((item) => (
                  <tr key={item.id}>
                    <td className="border-b border-[#e2eaf3] p-2 text-center align-top">{item.number}</td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top"><input className={inputClass} value={item.service} onChange={(e) => updateItem(item.id, { service: e.target.value })} /></td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top"><input className={inputClass} value={item.hsn} onChange={(e) => updateItem(item.id, { hsn: e.target.value })} /></td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top"><input className={inputClass} type="number" min={0} value={item.quantity} onChange={(e) => updateItem(item.id, { quantity: Number(e.target.value) })} /></td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top">
                      <input
                        className={inputClass}
                        type="number"
                        min={0}
                        value={item.rate === 0 ? "" : item.rate}
                        onChange={(e) => updateItem(item.id, { rate: e.target.value === "" ? 0 : Number(e.target.value) })}
                      />
                    </td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top"><input className={inputClass} type="number" min={0} max={100} value={item.discountPercent} onChange={(e) => updateItem(item.id, { discountPercent: Number(e.target.value) })} /></td>
                    <td className={moneyCellClass}>{formatCurrency(item.taxable)}</td>
                    <td className={moneyCellClass}>{formatCurrency(item.gstAmount)}</td>
                    <td className={moneyCellClass}>{formatCurrency(item.total)}</td>
                    <td className="border-b border-[#e2eaf3] p-2 align-top">
                      <button className={secondaryButtonClass} type="button" onClick={() => items.length > 1 && setItems(items.filter((row) => row.id !== item.id))}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className={primaryButtonClass} type="button" onClick={() => setItems([...items, createItem()])}>+ Add Row</button>
        </section>

        <section className="grid grid-cols-[1fr_360px] gap-8 border-b border-[#e2eaf3] px-9 py-7">
          <div>
            <SectionTitle>GST Settings</SectionTitle>
            <div className="mb-4 grid gap-3">
              <Radio label="Intra-State" hint="CGST + SGST" checked={gstMode === "intra"} onChange={() => setGstMode("intra")} />
              <Radio label="Inter-State" hint="IGST" checked={gstMode === "inter"} onChange={() => setGstMode("inter")} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GST Rate">
                <select className={inputClass} value={gstRate} onChange={(e) => setGstRate(Number(e.target.value))}>
                  {[0, 5, 12, 18, 28].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}
                </select>
              </Field>
              <Field label="Round Off">
                <select className={inputClass} value={roundOff} onChange={(e) => setRoundOff(e.target.value as RoundOff)}>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </Field>
            </div>
            <p className="text-xs font-bold text-[#52637a]">
              {gstMode === "intra" ? "GST is split equally into CGST and SGST." : "Full GST is shown as IGST."} Grand total stays the same; only tax breakup changes.
            </p>
          </div>
          <SummaryCard gstMode={gstMode} gstRate={gstRate} summary={summary} />
        </section>

        <section className={sectionGridClass}>
          <div>
            <SectionTitle>Bank & Payment Details</SectionTitle>
            <textarea className={textareaClass} value={company.bank} onChange={(e) => setCompany({ ...company, bank: e.target.value })} />
          </div>
          <div>
            <SectionTitle>Notes / Terms & Conditions</SectionTitle>
            <textarea className={textareaClass} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment due within 30 days." />
          </div>
        </section>

        <section className={sectionGridClass}>
          <div>
            <SectionTitle>Amount in Words</SectionTitle>
            <p className="font-bold text-[#33516e]">{numberToIndianWords(summary.grandTotal)}</p>
          </div>
          <div>
            <SectionTitle>Actions</SectionTitle>
            <div className="flex gap-3">
              <button className={primaryButtonClass} type="button" onClick={downloadInvoice}>Download Invoice</button>
            </div>
          </div>
        </section>

        <section className="px-9 py-7">
          <div className="flex justify-end">
            <button className={secondaryButtonClass} type="button" onClick={logout}>
              Logout
            </button>
          </div>
        </section>
      </main>

      <PdfPreview
        refElement={pdfRef}
        company={company}
        client={client}
        computedItems={computedItems}
        gstMode={gstMode}
        gstRate={gstRate}
        invoiceDate={invoiceDate}
        invoiceNumber={invoiceNumber}
        notes={notes}
        summary={summary}
      />
    </>
  );
}

const inputClass = "min-w-0 w-full rounded border border-[#c8d6e6] bg-white px-3 py-2 text-[#172033] outline-none focus:border-[#1769aa] focus:ring-4 focus:ring-[#1769aa]/10";
const textareaClass = `${inputClass} min-h-24 resize-y`;
const sectionClass = "border-b border-[#e2eaf3] px-9 py-7";
const sectionGridClass = `${sectionClass} grid grid-cols-2 gap-8`;
const primaryButtonClass = "rounded border border-[#1769aa] bg-[#1769aa] px-4 py-2 font-bold text-white hover:bg-[#0b5b98]";
const secondaryButtonClass = "rounded border border-[#c8d6e6] bg-white px-4 py-2 font-bold text-[#33516e] hover:bg-[#eef4fb]";
const moneyCellClass = "whitespace-nowrap border-b border-[#e2eaf3] p-2 font-bold text-[#0b3f70]";

function Field({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1.5 block text-xs font-bold uppercase text-[#52637a]">{label}</span>
      {children}
    </label>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-4 text-lg font-bold text-[#0b3f70]">{children}</h2>;
}

function Radio({ checked, hint, label, onChange }: { checked: boolean; hint: string; label: string; onChange: () => void }) {
  return (
    <label className="flex items-center gap-3 font-bold text-[#33516e]">
      <input className="h-4 w-4" type="radio" checked={checked} onChange={onChange} />
      {label} <span className="text-xs text-[#52637a]">({hint})</span>
    </label>
  );
}

function SummaryCard({
  gstMode,
  gstRate,
  summary,
}: {
  gstMode: GstMode;
  gstRate: number;
  summary: ReturnType<typeof useInvoiceSummaryShape>;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-[#d6e2f0]">
      <SummaryRow label="Subtotal" value={formatCurrency(summary.subtotal)} />
      <SummaryRow label="Discount" value={formatCurrency(summary.discount)} />
      <SummaryRow label="Taxable Value" value={formatCurrency(summary.taxable)} />
      {gstMode === "intra" ? (
        <>
          <SummaryRow label={`CGST (${gstRate / 2}%)`} value={formatCurrency(summary.cgst)} />
          <SummaryRow label={`SGST (${gstRate / 2}%)`} value={formatCurrency(summary.sgst)} />
        </>
      ) : (
        <SummaryRow label={`IGST (${gstRate}%)`} value={formatCurrency(summary.igst)} />
      )}
      <SummaryRow label="Round Off" value={formatCurrency(summary.roundOffAmount)} />
      <SummaryRow label="Grand Total" value={formatCurrency(summary.grandTotal)} total />
    </div>
  );
}

function useInvoiceSummaryShape() {
  return {
    subtotal: 0,
    discount: 0,
    taxable: 0,
    gstAmount: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    roundOffAmount: 0,
    grandTotal: 0,
  };
}

function SummaryRow({ label, total, value }: { label: string; total?: boolean; value: string }) {
  return (
    <p className={`flex justify-between gap-6 border-b border-[#e2eaf3] px-4 py-3 last:border-b-0 ${total ? "bg-[#1769aa] font-bold text-white" : ""}`}>
      <span>{label}</span>
      <span className="font-bold">{value}</span>
    </p>
  );
}

function PdfPreview({
  client,
  company,
  computedItems,
  gstMode,
  gstRate,
  invoiceDate,
  invoiceNumber,
  notes,
  refElement,
  summary,
}: {
  client: Client;
  company: Company;
  computedItems: Array<LineItem & { number: number; gross: number; discount: number; taxable: number; gstAmount: number; total: number }>;
  gstMode: GstMode;
  gstRate: number;
  invoiceDate: string;
  invoiceNumber: string;
  notes: string;
  refElement: React.RefObject<HTMLDivElement | null>;
  summary: ReturnType<typeof useInvoiceSummaryShape>;
}) {
  return (
    <div ref={refElement} className="fixed -left-[9999px] top-0 w-[794px] bg-white p-9 text-[#172033]">
      <div className="flex justify-between gap-8 border-b-4 border-[#1769aa] pb-6">
        <div className="flex items-center gap-4">
          <img className="h-20 w-20 rounded-lg border border-[#d6e2f0] object-contain p-1" src={logoUrl} alt="AAKAR solutions logo" />
          <div>
            <div className="text-2xl font-bold text-[#0b3f70]">AAKAR solutions</div>
            <div className="text-sm font-bold uppercase text-[#52637a]">GST Invoice</div>
          </div>
        </div>
        <div className="text-right">
          <p><strong>Invoice No.</strong><br />{invoiceNumber}</p>
          <p className="mt-2"><strong>Invoice Date</strong><br />{invoiceDate}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-7 border-b border-[#e2eaf3] py-6">
        <PdfDetails title="Seller Details" rows={[
          ["Business Name", "AAKAR solutions"],
          ["Address", company.address || "-"],
          ["GSTIN", company.gstin || "-"],
          ["Contact", [company.email, company.phone].filter(Boolean).join(" | ") || "-"],
        ]} />
        <PdfDetails title="Client Details" rows={[
          ["Client Name", client.name || "-"],
          ["Address", client.address || "-"],
          ["GSTIN", client.gstin || "-"],
          ["Email", client.email || "-"],
        ]} />
      </div>

      <div className="border-b border-[#e2eaf3] py-6">
        <SectionTitle>Line Items</SectionTitle>
        <table className="w-full border-collapse text-xs">
          <thead className="bg-[#1769aa] text-left uppercase text-white">
            <tr>{["#", "Service", "HSN/SAC", "Qty", "Rate", "Disc", "Taxable", "GST", "Total"].map((head) => <th className="p-2" key={head}>{head}</th>)}</tr>
          </thead>
          <tbody>
            {computedItems.map((item) => (
              <tr key={item.id}>
                <td className="border-b border-[#e2eaf3] p-2">{item.number}</td>
                <td className="border-b border-[#e2eaf3] p-2">{item.service || "-"}</td>
                <td className="border-b border-[#e2eaf3] p-2">{item.hsn || "-"}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{item.quantity}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.rate)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{item.discountPercent}%</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.taxable)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.gstAmount)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-7 pt-6">
        <PdfDetails title="Payment & Terms" rows={[
          ["GST Rate", `${gstRate}%`],
          ["Amount in Words", numberToIndianWords(summary.grandTotal)],
          ["Bank Details", company.bank || "-"],
          ["Notes / Terms", notes || "-"],
        ]} />
        <SummaryCard gstMode={gstMode} gstRate={gstRate} summary={summary} />
      </div>
    </div>
  );
}

function getFriendlyAuthError(message: string, fallback: string) {
  const normalized = message.toLowerCase();

  if (normalized.includes("invalid login credentials")) {
    return "Invalid email or password. Please check and try again.";
  }

  if (normalized.includes("email not confirmed")) {
    return "Please confirm your email before logging in.";
  }

  if (normalized.includes("user already registered")) {
    return "This email is already registered. Please log in instead.";
  }

  if (normalized.includes("rate limit")) {
    return "Too many attempts. Please wait a moment and try again.";
  }

  if (normalized.includes("network")) {
    return "Network error. Please check your connection and try again.";
  }

  if (normalized.includes("provider is not enabled") || normalized.includes("unsupported provider")) {
    return "Google sign-in is not enabled in Supabase yet. Turn on Google in Auth providers, then try again.";
  }

  return message || fallback;
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5 shrink-0" focusable="false">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303C33.655 32.659 29.403 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.157 7.956 3.047l5.657-5.657C34.074 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
      <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.157 7.956 3.047l5.657-5.657C34.074 6.053 29.268 4 24 4c-7.682 0-14.354 4.337-17.694 10.691z" />
      <path fill="#4CAF50" d="M24 44c5.16 0 9.863-1.977 13.409-5.191l-6.19-5.238C29.128 35.091 26.715 36 24 36c-5.382 0-9.625-3.324-11.292-7.936l-6.52 5.02C9.497 39.556 16.227 44 24 44z" />
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a11.98 11.98 0 0 1-4.084 5.571l.003-.002 6.19 5.238C36.965 40.466 44 35 44 24c0-1.341-.138-2.65-.389-3.917z" />
    </svg>
  );
}

function PdfDetails({ rows, title }: { rows: Array<[string, string]>; title: string }) {
  return (
    <div>
      <h2 className="mb-3 text-base font-bold text-[#0b3f70]">{title}</h2>
      {rows.map(([label, value]) => (
        <div className="mb-2" key={label}>
          <div className="text-[11px] font-bold uppercase text-[#52637a]">{label}</div>
          <div className="whitespace-pre-wrap">{value}</div>
        </div>
      ))}
    </div>
  );
}
