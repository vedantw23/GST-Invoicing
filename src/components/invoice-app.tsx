"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { calculateInvoiceItems, calculateInvoiceTotals, numberToIndianWords } from "@/lib/invoice-calculations";
import type { ComputedInvoiceItem, Customer, GstMode, Invoice, InvoiceItem, InvoiceTemplatePreferences, RoundOff, Seller } from "@/lib/invoice-types";

type LineItem = InvoiceItem;
type Client = Customer;
type Company = Seller;

const logoUrl = "https://i.ibb.co/tTXbQsn8/Screenshot-2026-06-16-112853.png";
const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const defaultInvoiceTitle = "Invoice";
const defaultInvoiceTheme = "#16845b";
const invoiceThemePresets = [
  { name: "Green", color: "#16845b" },
  { name: "Blue", color: "#1769aa" },
  { name: "Teal", color: "#0f766e" },
  { name: "Navy", color: "#1e3a8a" },
  { name: "Slate", color: "#475569" },
  { name: "Berry", color: "#9f1239" },
];
const maxLogoBytes = 500 * 1024;

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function formatCurrency(amount: number) {
  return currencyFormatter.format(Number(amount) || 0);
}

function invoiceExportScale(element: HTMLElement) {
  return Math.min(2, 16000 / Math.max(element.offsetWidth, element.offsetHeight));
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

type CatalogueItem = {
  id: string;
  name: string;
  description: string;
  hsn: string;
  unit: string;
  price: number;
  gstRate: number;
};

function createInvoiceItem(catalogue?: CatalogueItem): LineItem {
  return {
    ...createItem(),
    service: catalogue?.name ?? "",
    hsn: catalogue?.hsn ?? "",
    unit: catalogue?.unit ?? "",
    rate: catalogue?.price ?? 0,
    gstRate: catalogue?.gstRate,
    description: catalogue?.description ?? "",
  };
}

function cleanGstin(value: string) {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 15);
}

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

function readableTextColor(hex: string) {
  const channels = hex.slice(1).match(/.{2}/g)?.map((channel) => Number.parseInt(channel, 16)) ?? [0, 0, 0];
  const luminance = (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / 255;
  return luminance > 0.62 ? "#172033" : "#ffffff";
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
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function createGuestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `guest-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getOrCreateGuestId() {
  try {
    const existing = localStorage.getItem("aakar:guest:id");
    if (existing && /^[a-zA-Z0-9-]{12,80}$/.test(existing)) return existing;
    const next = createGuestId();
    localStorage.setItem("aakar:guest:id", next);
    return next;
  } catch {
    return createGuestId();
  }
}

export function InvoiceApp() {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const pdfRef = useRef<HTMLDivElement>(null);

  const [user, setUser] = useState<User | null>(null);
  const [guestMode, setGuestMode] = useState(false);
  const guestModeRef = useRef(false);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [guestStorageWarning, setGuestStorageWarning] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authError, setAuthError] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [isReady, setIsReady] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [dueDate, setDueDate] = useState("");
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
  const [activeTab, setActiveTab] = useState<"invoices" | "items">("invoices");
  const [editingInvoice, setEditingInvoice] = useState(true);
  const [savedInvoices, setSavedInvoices] = useState<Invoice[]>([]);
  const [savedInvoicesOpen, setSavedInvoicesOpen] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [catalogue, setCatalogue] = useState<CatalogueItem[]>([]);
  const [catalogueDraft, setCatalogueDraft] = useState<CatalogueItem | null>(null);
  const [loadedStorageUserId, setLoadedStorageUserId] = useState<string | null>(null);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [editorSection, setEditorSection] = useState<"invoice" | "items">("invoice");
  const [copyMessage, setCopyMessage] = useState("");
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailStatus, setEmailStatus] = useState("");
  const [whatsAppOpen, setWhatsAppOpen] = useState(false);
  const [whatsAppPhone, setWhatsAppPhone] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const [shareExpiry, setShareExpiry] = useState("30");
  const [shareUrl, setShareUrl] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const [cloudStatus, setCloudStatus] = useState("");
  const [guestImportId, setGuestImportId] = useState<string | null>(null);
  const [guestImportDismissed, setGuestImportDismissed] = useState(false);
  const [guestImportBusy, setGuestImportBusy] = useState(false);
  const [guestImportMessage, setGuestImportMessage] = useState("");
  const [documentTitle, setDocumentTitle] = useState(defaultInvoiceTitle);
  const [themeColor, setThemeColor] = useState(defaultInvoiceTheme);
  const [templateLogo, setTemplateLogo] = useState<string | null>(null);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [templatePreferences, setTemplatePreferences] = useState<InvoiceTemplatePreferences>({
    documentTitle: defaultInvoiceTitle,
    themeColor: defaultInvoiceTheme,
    logoDataUrl: null,
  });
  const [accountHadTemplatePreferences, setAccountHadTemplatePreferences] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState("");
  const storagePrefix = user ? `aakar:${user.id}` : guestMode && guestId ? `aakar:guest:${guestId}` : "aakar:guest:unselected";
  const companyKey = `${storagePrefix}:${guestMode ? "business" : "company"}`;
  const clientsKey = `${storagePrefix}:clients`;
  const sequenceKey = `${storagePrefix}:sequence`;
  const invoicesKey = `${storagePrefix}:invoices`;
  const draftKey = `${storagePrefix}:${guestMode ? "draft" : "invoice-draft"}`;
  const catalogueKey = `${storagePrefix}:items`;
  const templateKey = `${storagePrefix}:${guestMode ? "preferences" : "invoice-template"}`;
  const storageReady = Boolean(user && loadedStorageUserId === user.id) || Boolean(guestMode && guestId && loadedStorageUserId === `guest:${guestId}`);
  const logoSrc = templateLogo ?? company.logoUrl ?? "";

  const computedItems = useMemo(() => calculateInvoiceItems(items, gstRate), [items, gstRate]);
  const summary = useMemo(
    () => calculateInvoiceTotals(computedItems, gstMode, roundOff),
    [computedItems, gstMode, roundOff],
  );
  const catalogueUsage = useMemo(() => {
    const usage = new Map<string, { invoices: Set<string>; billedTotal: number }>();
    for (const invoice of savedInvoices) {
      for (const item of calculateInvoiceItems(invoice.items ?? [], invoice.gstRate)) {
        if (!item.service.trim()) continue;
        const key = `${item.service.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`;
        const current = usage.get(key) ?? { invoices: new Set<string>(), billedTotal: 0 };
        current.invoices.add(invoice.invoiceNumber);
        current.billedTotal += item.total;
        usage.set(key, current);
      }
    }
    return usage;
  }, [savedInvoices]);

  useEffect(() => {
    setIsReady(true);
    supabase.auth.getSession().then(({ data }) => {
      if (!guestModeRef.current) setUser(data.session?.user ?? null);
    }).catch(() => {
      // Guest access remains available when Supabase is unreachable.
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (guestModeRef.current) return;
      setUser(session?.user ?? null);
    });

    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!user) return;

    const savedCompany = storageGet<Company>(companyKey, company);
    setCompany(savedCompany);
    setClients(storageGet<Client[]>(clientsKey, []));
    const localInvoices = storageGet<Invoice[]>(invoicesKey, []);
    setSavedInvoices(localInvoices);
    setCatalogue(storageGet<CatalogueItem[]>(catalogueKey, []));
    const preferences = storageGet<InvoiceTemplatePreferences | null>(templateKey, null);
    setAccountHadTemplatePreferences(Boolean(preferences));
    const savedPreferences: InvoiceTemplatePreferences = {
      documentTitle: preferences?.documentTitle || defaultInvoiceTitle,
      themeColor: isHexColor(preferences?.themeColor) ? preferences.themeColor : defaultInvoiceTheme,
      logoDataUrl: preferences?.logoDataUrl ?? null,
    };
    setTemplatePreferences(savedPreferences);
    const draft = storageGet<Invoice | null>(draftKey, null);
    if (draft) {
      setInvoiceNumber(draft.invoiceNumber);
      setInvoiceDate(draft.invoiceDate);
      setDueDate(draft.dueDate ?? "");
      setCompany(draft.company ?? savedCompany);
      setClient(draft.client ?? { name: "", address: "", gstin: "", email: "" });
      setGstRate(draft.gstRate ?? 18);
      setGstMode(draft.gstMode ?? "intra");
      setRoundOff(draft.roundOff ?? "yes");
      setNotes(draft.notes ?? "");
      setItems(draft.items?.length ? draft.items : [createInvoiceItem()]);
      setDocumentTitle(draft.documentTitle ?? savedPreferences.documentTitle);
      setThemeColor(isHexColor(draft.themeColor) ? draft.themeColor : savedPreferences.themeColor);
      setTemplateLogo(draft.logoDataUrl ?? savedPreferences.logoDataUrl);
    } else {
      const date = todayIso();
      setInvoiceDate(date);
      setDueDate("");
      setInvoiceNumber(generateInvoiceNumber(date));
      setClient({ name: "", address: "", gstin: "", email: "" });
      setItems([createInvoiceItem()]);
      setDocumentTitle(savedPreferences.documentTitle);
      setThemeColor(savedPreferences.themeColor);
      setTemplateLogo(savedPreferences.logoDataUrl);
    }
    setEditingInvoice(true);
    setLoadedStorageUserId(user.id);
    try {
      const pendingImportId = storageGet<string | null>("aakar:guest:pending-import", null);
      if (pendingImportId && /^[a-zA-Z0-9-]{12,80}$/.test(pendingImportId)) {
        setGuestImportId(pendingImportId);
        setGuestImportDismissed(false);
        setGuestImportMessage("");
      }
    } catch {
      // The account can still load even if browser storage is unavailable.
    }
    void (async () => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return;
      try {
        const response = await fetch("/api/invoices", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const cloudResult = await response.json() as { invoices?: Invoice[]; error?: string };
        if (!response.ok || !Array.isArray(cloudResult.invoices)) {
          if (response.status !== 503) setCloudStatus(cloudResult.error || "Cloud invoices could not be loaded.");
          return;
        }
        const merged = new Map(cloudResult.invoices.map((invoice) => [invoice.invoiceNumber, invoice]));
        for (const localInvoice of localInvoices) merged.set(localInvoice.invoiceNumber, localInvoice);
        const allInvoices = Array.from(merged.values());
        setSavedInvoices((current) => {
          const latest = new Map(allInvoices.map((invoice) => [invoice.invoiceNumber, invoice]));
          for (const invoice of current) latest.set(invoice.invoiceNumber, invoice);
          const combined = Array.from(latest.values());
          storageSet(invoicesKey, combined);
          return combined;
        });
        let failed = false;
        for (const localInvoice of localInvoices) {
          const migration = await fetch("/api/invoices", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify(localInvoice),
          });
          if (!migration.ok) failed = true;
        }
        setCloudStatus(failed ? "Invoices remain saved in this browser; some cloud sync needs attention." : "Invoices synced across devices.");
      } catch {
        setCloudStatus("Cloud sync is unavailable. Your browser copy is preserved.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, user]);

  useEffect(() => {
    if (!guestMode || !guestId) return;
    const guestPrefix = `aakar:guest:${guestId}`;
    const guestCompany = storageGet<Company>(`${guestPrefix}:business`, { address: "", gstin: "", email: "", phone: "", bank: "" });
    const guestClients = storageGet<Client[]>(`${guestPrefix}:clients`, []);
    const guestInvoices = storageGet<Invoice[]>(`${guestPrefix}:invoices`, []);
    const guestItems = storageGet<CatalogueItem[]>(`${guestPrefix}:items`, []);
    const savedPreferences = storageGet<InvoiceTemplatePreferences>(`${guestPrefix}:preferences`, {
      documentTitle: defaultInvoiceTitle,
      themeColor: defaultInvoiceTheme,
      logoDataUrl: null,
    });
    const preferences: InvoiceTemplatePreferences = {
      documentTitle: savedPreferences.documentTitle || defaultInvoiceTitle,
      themeColor: isHexColor(savedPreferences.themeColor) ? savedPreferences.themeColor : defaultInvoiceTheme,
      logoDataUrl: savedPreferences.logoDataUrl ?? null,
    };
    const draft = storageGet<Invoice | null>(`${guestPrefix}:draft`, null);
    setCompany(guestCompany);
    setClients(guestClients);
    setSavedInvoices(guestInvoices);
    setCatalogue(guestItems);
    setTemplatePreferences(preferences);
    if (draft) {
      setInvoiceNumber(draft.invoiceNumber);
      setInvoiceDate(draft.invoiceDate);
      setDueDate(draft.dueDate ?? "");
      setCompany(draft.company ?? guestCompany);
      setClient(draft.client ?? { name: "", address: "", gstin: "", email: "" });
      setGstRate(draft.gstRate ?? 18);
      setGstMode(draft.gstMode ?? "intra");
      setRoundOff(draft.roundOff ?? "yes");
      setNotes(draft.notes ?? "");
      setItems(draft.items?.length ? draft.items : [createInvoiceItem()]);
      setDocumentTitle(draft.documentTitle ?? preferences.documentTitle);
      setThemeColor(isHexColor(draft.themeColor) ? draft.themeColor : preferences.themeColor);
      setTemplateLogo(draft.logoDataUrl ?? preferences.logoDataUrl);
    } else {
      const date = todayIso();
      setInvoiceDate(date);
      setDueDate("");
      const sequences = storageGet<Record<string, number>>(`${guestPrefix}:sequence`, {});
      const fiscalYear = getFiscalYear(date);
      setInvoiceNumber(`INV-${fiscalYear}-${String(sequences[fiscalYear] || 1).padStart(3, "0")}`);
      setClient({ name: "", address: "", gstin: "", email: "" });
      setItems([createInvoiceItem()]);
      setGstRate(18);
      setGstMode("intra");
      setRoundOff("yes");
      setNotes("");
      setDocumentTitle(preferences.documentTitle);
      setThemeColor(preferences.themeColor);
      setTemplateLogo(preferences.logoDataUrl);
    }
    setActiveTab("invoices");
    setEditingInvoice(true);
    setLoadedStorageUserId(`guest:${guestId}`);
    setGuestStorageWarning(!storageSet(`${guestPrefix}:last-opened`, Date.now()));
  }, [guestId, guestMode]);

  useEffect(() => {
    if (!storageReady) return;
    storageSet<InvoiceTemplatePreferences>(templateKey, templatePreferences);
  }, [loadedStorageUserId, storageReady, templateKey, templatePreferences]);

  useEffect(() => {
    if (!storageReady) return;
    storageSet(companyKey, company);
  }, [company, companyKey, loadedStorageUserId, storageReady]);

  useEffect(() => {
    if (!storageReady) return;
    storageSet(clientsKey, clients);
  }, [clients, clientsKey, loadedStorageUserId, storageReady]);

  useEffect(() => {
    if (!storageReady || !invoiceDate) return;
    const draft: Invoice = {
      invoiceNumber,
      invoiceDate,
      dueDate,
      company,
      client,
      gstRate,
      gstMode,
      roundOff,
      notes,
      items,
      documentTitle,
      themeColor,
      totals: summary,
    };
    storageSet(draftKey, draft);
  }, [client, company, documentTitle, draftKey, dueDate, gstMode, gstRate, invoiceDate, invoiceNumber, items, loadedStorageUserId, notes, roundOff, summary, templateLogo, themeColor, storageReady]);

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

  function continueAsGuest() {
    guestModeRef.current = true;
    setGuestId(getOrCreateGuestId());
    setGuestStorageWarning(false);
    setGuestMode(true);
    setUser(null);
    setAuthMessage("");
    setCloudStatus("");
  }

  function leaveGuestModeForAuth() {
    if (guestId) storageSet("aakar:guest:pending-import", guestId);
    guestModeRef.current = false;
    setGuestMode(false);
    setLoadedStorageUserId(null);
    setAuthMode("login");
    setAuthMessage("");
    void supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null)).catch(() => setUser(null));
  }

  async function importGuestData() {
    if (!guestImportId || !user) return;
    setGuestImportBusy(true);
    setGuestImportMessage("");
    const guestPrefix = `aakar:guest:${guestImportId}`;
    const guestInvoices = storageGet<Invoice[]>(`${guestPrefix}:invoices`, []);
    const guestItems = storageGet<CatalogueItem[]>(`${guestPrefix}:items`, []);
    const existingNumbers = new Set(savedInvoices.map((invoice) => invoice.invoiceNumber));
    const newInvoices = guestInvoices.filter((invoice) => !existingNumbers.has(invoice.invoiceNumber));
    const invoiceMerge = [...savedInvoices, ...newInvoices];
    const existingItemKeys = new Set(catalogue.map((item) => `${item.name.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`));
    const newItems = guestItems.filter((item) => {
      const key = `${item.name.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`;
      if (existingItemKeys.has(key)) return false;
      existingItemKeys.add(key);
      return true;
    });
    const itemMerge = [...catalogue, ...newItems];
    const invoicesSaved = storageSet(invoicesKey, invoiceMerge);
    const itemsSaved = storageSet(catalogueKey, itemMerge);
    if (!invoicesSaved || !itemsSaved) {
      setGuestImportMessage("Browser storage could not save all imported data. Guest copies are still preserved; check available storage and try again.");
      setGuestImportBusy(false);
      return;
    }
    setSavedInvoices(invoiceMerge);
    setCatalogue(itemMerge);
    const accountSequences = storageGet<Record<string, number>>(sequenceKey, {});
    for (const invoice of invoiceMerge) {
      const match = invoice.invoiceNumber.match(/^INV-(\d{4}-\d{2})-(\d+)$/);
      if (!match) continue;
      const nextSequence = Number(match[2]) + 1;
      accountSequences[match[1]] = Math.max(accountSequences[match[1]] ?? 1, nextSequence);
    }
    storageSet(sequenceKey, accountSequences);

    const guestBusiness = storageGet<Company>(`${guestPrefix}:business`, { address: "", gstin: "", email: "", phone: "", bank: "" });
    const accountBusiness = storageGet<Company | null>(companyKey, null);
    if (!accountBusiness || (!accountBusiness.name && !accountBusiness.address && !accountBusiness.gstin)) {
      storageSet(companyKey, guestBusiness);
      setCompany(guestBusiness);
    }
    const guestPreferences = storageGet<InvoiceTemplatePreferences>(`${guestPrefix}:preferences`, {
      documentTitle: defaultInvoiceTitle,
      themeColor: defaultInvoiceTheme,
      logoDataUrl: null,
    });
    let preferencesImported = false;
    try {
      if (!accountHadTemplatePreferences) {
        const cleanPreferences = { ...guestPreferences, themeColor: isHexColor(guestPreferences.themeColor) ? guestPreferences.themeColor : defaultInvoiceTheme };
        preferencesImported = storageSet(templateKey, cleanPreferences);
        if (preferencesImported) setTemplatePreferences(cleanPreferences);
      }
      localStorage.removeItem("aakar:guest:pending-import");
    } catch {
      // Imported data remains saved; the guest copy is intentionally retained.
    }

    let synced = 0;
    for (const invoice of newInvoices) if (await syncInvoiceToCloud(invoice)) synced += 1;
    const importMessage = `Imported ${newInvoices.length} invoice(s) and ${newItems.length} item(s)${preferencesImported ? ", plus template preferences" : ""}. Guest data remains on this device. ${synced === newInvoices.length ? "Invoice cloud sync completed." : "Some invoices are saved locally and still need cloud sync."}`;
    setGuestImportMessage(importMessage);
    setCloudStatus(importMessage);
    setGuestImportId(null);
    setGuestImportBusy(false);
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

  async function logout() {
    await supabase.auth.signOut();
    setAuthPassword("");
    guestModeRef.current = false;
    setGuestMode(false);
    setLoadedStorageUserId(null);
  }

  function updateItem(id: string, patch: Partial<LineItem>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function startNewInvoice() {
    const date = todayIso();
    setInvoiceDate(date);
    setDueDate("");
    setInvoiceNumber(generateInvoiceNumber(date));
    setClient({ name: "", address: "", gstin: "", email: "" });
    setItems([createInvoiceItem()]);
    setGstRate(18);
    setGstMode("intra");
    setRoundOff("yes");
    setNotes("");
    setDocumentTitle(templatePreferences.documentTitle);
    setThemeColor(templatePreferences.themeColor);
    setTemplateLogo(templatePreferences.logoDataUrl);
    setLogoUploadError("");
    setSavedInvoicesOpen(false);
    setSaveMessage("");
    setEditingInvoice(true);
  }

  function openInvoice(invoice: Invoice) {
    setInvoiceNumber(invoice.invoiceNumber);
    setInvoiceDate(invoice.invoiceDate);
    setDueDate(invoice.dueDate ?? "");
    setCompany(invoice.company);
    setClient(invoice.client);
    setGstRate(invoice.gstRate);
    setGstMode(invoice.gstMode);
    setRoundOff(invoice.roundOff);
    setNotes(invoice.notes);
    setItems(invoice.items);
    setDocumentTitle(invoice.documentTitle ?? templatePreferences.documentTitle);
    setThemeColor(isHexColor(invoice.themeColor) ? invoice.themeColor : templatePreferences.themeColor);
    setTemplateLogo(invoice.logoDataUrl ?? templatePreferences.logoDataUrl);
    setLogoUploadError("");
    setSavedInvoicesOpen(false);
    setSaveMessage("");
    setEditingInvoice(true);
  }

  async function accessToken() {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }

  async function syncInvoiceToCloud(invoice: Invoice) {
    const token = await accessToken();
    if (!token) return false;
    const response = await fetch("/api/invoices", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(invoice),
    });
    return response.ok;
  }

  function currentInvoice(): Invoice {
    return {
      invoiceNumber,
      invoiceDate,
      dueDate,
      company,
      client,
      gstRate,
      gstMode,
      roundOff,
      notes,
      documentTitle,
      themeColor,
      logoDataUrl: templateLogo,
      items: computedItems.map(({ number: _number, gross: _gross, discount: _discount, taxable: _taxable, gstAmount: _gst, total: _total, ...item }) => item),
      totals: summary,
    };
  }

  async function deleteSavedInvoice(invoiceNumberToDelete: string) {
    if (!window.confirm(`Delete saved invoice ${invoiceNumberToDelete}? This cannot be undone.`)) return;
    const next = savedInvoices.filter((invoice) => invoice.invoiceNumber !== invoiceNumberToDelete);
    setSavedInvoices(next);
    storageSet(invoicesKey, next);
    try {
      const token = await accessToken();
      if (!token) return;
      const response = await fetch(`/api/invoices/${encodeURIComponent(invoiceNumberToDelete)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      setCloudStatus(response.ok ? "Invoice deleted from cloud and this browser." : "Deleted locally; cloud deletion needs attention.");
    } catch {
      setCloudStatus("Deleted locally; cloud deletion needs attention.");
    }
  }

  async function persistInvoice() {
    if (!validateInvoice()) return false;
    const invoice = currentInvoice();
    const isNewInvoice = !savedInvoices.some((saved) => saved.invoiceNumber === invoiceNumber);
    if (isNewInvoice) incrementInvoiceSequence(invoiceDate);
    const next = [...savedInvoices.filter((saved) => saved.invoiceNumber !== invoiceNumber), invoice];
    setSavedInvoices(next);
    const localSaved = storageSet(invoicesKey, next);
    if (!localSaved) {
      setGuestStorageWarning(true);
      setSaveMessage("Browser storage is unavailable; this invoice may not survive refresh.");
    }
    const catalogueKeys = new Set(catalogue.map((item) => `${item.name.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`));
    const nextCatalogue = [...catalogue];
    for (const item of invoice.items) {
      if (!item.service.trim()) continue;
      const key = `${item.service.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`;
      if (catalogueKeys.has(key)) continue;
      catalogueKeys.add(key);
      nextCatalogue.push({
        id: `invoice-item:${invoice.invoiceNumber}:${item.id}`,
        name: item.service.trim(),
        description: item.description ?? "",
        hsn: item.hsn,
        unit: item.unit ?? "unit",
        price: item.rate,
        gstRate: item.gstRate ?? invoice.gstRate,
      });
    }
    if (nextCatalogue.length !== catalogue.length) {
      setCatalogue(nextCatalogue);
      storageSet(catalogueKey, nextCatalogue);
    }
    if (guestMode) {
      setSaveMessage(localSaved ? "Invoice saved on this device." : "Browser storage is unavailable.");
      setCloudStatus("Guest Mode keeps invoice data on this device only.");
      window.setTimeout(() => setSaveMessage(""), 3500);
      return localSaved;
    }
    setSaveMessage(localSaved ? "Invoice saved in this browser." : "Browser storage is unavailable.");
    try {
      const synced = await syncInvoiceToCloud(invoice);
      setCloudStatus(synced ? "Invoice synced to Supabase." : "Browser copy saved. Apply the database migration for cloud sync.");
      if (synced && localSaved) setSaveMessage("Invoice saved and synced.");
    } catch {
      setCloudStatus("Browser copy saved. Cloud sync is currently unavailable.");
    }
    window.setTimeout(() => setSaveMessage(""), 3500);
    return localSaved;
  }

  function invoiceShareText() {
    return [
      `Invoice ${invoiceNumber}`,
      `Customer: ${client.name || "-"}`,
      client.phone ? `Customer phone: ${client.phone}` : "",
      client.shippingAddress ? `Shipping address: ${client.shippingAddress}` : "",
      `Invoice date: ${invoiceDate || "-"}`,
      dueDate ? `Due date: ${dueDate}` : "",
      `Grand total: ${formatCurrency(summary.grandTotal)}`,
      `From: ${company.name || ""}`,
    ].filter(Boolean).join("\n");
  }

  async function copyInvoiceDetails() {
    try {
      await navigator.clipboard.writeText(invoiceShareText());
      setCopyMessage("Invoice details copied");
      window.setTimeout(() => setCopyMessage(""), 2500);
    } catch {
      setCopyMessage("Clipboard access is unavailable in this browser");
    }
  }

  function openEmailDialog() {
    setEmailTo(client.email || "");
    setEmailSubject(`Invoice ${invoiceNumber} from ${company.name || "your business"}`);
    setEmailBody(`Hello ${client.name || ""},\n\nPlease find invoice ${invoiceNumber} attached.\n\n${invoiceShareText()}`);
    setEmailStatus("");
    setEmailOpen(true);
  }

  function persistCatalogue(next: CatalogueItem[]) {
    setCatalogue(next);
    storageSet(catalogueKey, next);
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

  function collectInvoice(): Invoice {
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

  function saveInvoice() {
    if (!validateInvoice()) return false;
    return true;
  }

  async function createInvoicePdf() {
    if (!saveInvoice()) return null;
    const [{ jsPDF }, html2canvasModule] = await Promise.all([import("jspdf"), import("html2canvas")]);
    const html2canvas = html2canvasModule.default;

    if (!pdfRef.current) return null;

    const canvas = await html2canvas(pdfRef.current, {
      scale: invoiceExportScale(pdfRef.current),
      useCORS: true,
      backgroundColor: "#ffffff",
    });
    const pdf = new jsPDF("p", "pt", "a4");
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 24;
    const imageWidth = pageWidth - margin * 2;
    const pageContentHeight = pageHeight - margin * 2;
    const pageSliceHeight = Math.floor((pageContentHeight / imageWidth) * canvas.width);
    const sourceRoot = pdfRef.current;
    const table = sourceRoot.querySelector("table");
    const totalsBlock = sourceRoot.querySelector(".grid.grid-cols-2.gap-5.pt-5");
    const tableHead = table?.querySelector("thead");
    const tableBounds = table?.getBoundingClientRect();
    const rootBounds = sourceRoot.getBoundingClientRect();
    const canvasScale = canvas.width / rootBounds.width;
    const tableTop = tableBounds ? (tableBounds.top - rootBounds.top) * canvasScale : Number.POSITIVE_INFINITY;
    const tableBottom = tableBounds ? (tableBounds.bottom - rootBounds.top) * canvasScale : Number.NEGATIVE_INFINITY;
    const headerTop = tableHead ? (tableHead.getBoundingClientRect().top - rootBounds.top) * canvasScale : 0;
    const headerHeight = tableHead ? tableHead.getBoundingClientRect().height * canvasScale : 0;
    const totalsBounds = totalsBlock?.getBoundingClientRect();
    const totalsTop = totalsBounds ? (totalsBounds.top - rootBounds.top) * canvasScale : Number.POSITIVE_INFINITY;
    const totalsBottom = totalsBounds ? (totalsBounds.bottom - rootBounds.top) * canvasScale : Number.NEGATIVE_INFINITY;
    const itemRows = Array.from(table?.querySelectorAll("tbody tr") ?? []).map((row) => {
      const bounds = row.getBoundingClientRect();
      return {
        top: (bounds.top - rootBounds.top) * canvasScale,
        bottom: (bounds.bottom - rootBounds.top) * canvasScale,
      };
    });

    let sourceY = 0;
    let pageIndex = 0;

    while (sourceY < canvas.height) {
      const repeatTableHead = sourceY > tableTop && sourceY < tableBottom && headerHeight > 0;
      const repeatedHeight = repeatTableHead ? Math.ceil(headerHeight) : 0;
      const availableHeight = Math.max(1, pageSliceHeight - repeatedHeight);
      let sliceHeight = Math.min(availableHeight, canvas.height - sourceY);
      const proposedEnd = sourceY + sliceHeight;
      const splitRow = itemRows.find((row) => row.top < proposedEnd && row.bottom > proposedEnd);
      if (splitRow) {
        const rowStart = Math.floor(splitRow.top);
        const rowEnd = Math.ceil(splitRow.bottom);
        if (rowStart > sourceY) sliceHeight = rowStart - sourceY;
        else if (rowEnd - sourceY <= availableHeight) sliceHeight = rowEnd - sourceY;
      }
      const totalsPageStart = Math.floor(totalsTop);
      const proposedTotalsEnd = sourceY + sliceHeight;
      if (totalsTop < proposedTotalsEnd && totalsBottom > proposedTotalsEnd && totalsPageStart > sourceY) {
        sliceHeight = totalsPageStart - sourceY;
      }
      sliceHeight = Math.max(1, Math.min(sliceHeight, canvas.height - sourceY));

      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight + repeatedHeight;
      const pageCtx = pageCanvas.getContext("2d");
      if (!pageCtx) return null;
      if (repeatTableHead) {
        pageCtx.drawImage(canvas, 0, headerTop, canvas.width, headerHeight, 0, 0, canvas.width, repeatedHeight);
      }
      pageCtx.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, repeatedHeight, canvas.width, sliceHeight);

      const pageImageData = pageCanvas.toDataURL("image/png");
      if (pageIndex > 0) {
        pdf.addPage();
      }
      const renderedHeight = (pageCanvas.height * imageWidth) / canvas.width;
      pdf.addImage(pageImageData, "PNG", margin, margin, imageWidth, renderedHeight);

      sourceY += sliceHeight;
      pageIndex += 1;
    }

    return pdf;
  }

  async function downloadInvoice() {
    if (!saveInvoice()) return;
    const pdf = await createInvoicePdf();
    if (!pdf) return;
    pdf.save(`${invoiceNumber}.pdf`);
    void persistInvoice();
    const newDate = todayIso();
    setInvoiceDate(newDate);
    setInvoiceNumber(generateInvoiceNumber(newDate));
  }

  async function sendInvoiceEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saveInvoice()) return;
    setEmailBusy(true);
    setEmailStatus("");
    try {
      await persistInvoice();
      const pdf = await createInvoicePdf();
      if (!pdf) throw new Error("Could not generate the invoice PDF.");
      const bytes = new Uint8Array(pdf.output("arraybuffer"));
      if (bytes.length > 2_500_000) throw new Error("This invoice PDF is too large to email from the current deployment. Download it and attach it manually.");
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      const token = await accessToken();
      if (!token) throw new Error("Your session has expired. Sign in again.");
      const response = await fetch("/api/invoices/email", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceNumber, to: emailTo, subject: emailSubject, message: emailBody, pdfBase64: btoa(binary) }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Email provider could not accept the message.");
      setEmailStatus("Email accepted by Resend for delivery.");
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : "Could not send the invoice email.");
    } finally {
      setEmailBusy(false);
    }
  }

  async function sendInvoiceWhatsApp() {
    if (!saveInvoice()) return;
    void persistInvoice();
    const phoneDigits = whatsAppPhone.replace(/\D/g, "");
    const whatsappUrl = `https://wa.me/${phoneDigits}?text=${encodeURIComponent(invoiceShareText())}`;
    const fallbackTab = window.open("about:blank", "_blank");
    if (fallbackTab) fallbackTab.opener = null;
    let shareBlob: Blob | null = null;
    try {
      const pdf = await createInvoicePdf();
      if (!pdf) { fallbackTab?.close(); return; }
      const blob = pdf.output("blob");
      shareBlob = blob;
      const file = new File([blob], `${invoiceNumber}.pdf`, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: `Invoice ${invoiceNumber}`, text: invoiceShareText() });
        fallbackTab?.close();
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${invoiceNumber}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
      if (fallbackTab) fallbackTab.location.href = whatsappUrl;
      else window.open(whatsappUrl, "_blank", "noopener,noreferrer");
      setWhatsAppOpen(false);
      setCopyMessage("PDF downloaded. Attach it manually in WhatsApp; WhatsApp links cannot attach files.");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") { fallbackTab?.close(); return; }
      if (shareBlob) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(shareBlob);
        link.download = `${invoiceNumber}.pdf`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
        if (fallbackTab) fallbackTab.location.href = whatsappUrl;
        else window.open(whatsappUrl, "_blank", "noopener,noreferrer");
        setWhatsAppOpen(false);
        setCopyMessage("PDF downloaded. Attach it manually in WhatsApp; WhatsApp links cannot attach files.");
      } else {
        if (fallbackTab) fallbackTab.close();
        setCopyMessage(error instanceof Error ? error.message : "Could not prepare the WhatsApp invoice.");
      }
    }
  }

  async function createShareLink() {
    if (!saveInvoice()) return;
    setShareStatus("");
    try {
      await persistInvoice();
      const token = await accessToken();
      if (!token) throw new Error("Your session has expired. Sign in again.");
      const response = await fetch("/api/invoices/share", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceNumber, expiresInDays: shareExpiry === "never" ? "never" : Number(shareExpiry) }),
      });
      const result = await response.json() as { url?: string; error?: string; expiresAt?: string | null };
      if (!response.ok || !result.url) throw new Error(result.error || "Could not create the share link.");
      setShareUrl(result.url);
      setShareStatus(result.expiresAt ? `Link expires ${new Date(result.expiresAt).toLocaleString()}.` : "Link does not expire.");
    } catch (error) {
      setShareStatus(error instanceof Error ? error.message : "Could not create the share link.");
    }
  }

  async function revokeShareLink() {
    try {
      const token = await accessToken();
      if (!token) throw new Error("Your session has expired. Sign in again.");
      const response = await fetch(`/api/invoices/share/${encodeURIComponent(invoiceNumber)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not revoke link.");
      setShareUrl("");
      setShareStatus("Share link revoked.");
    } catch (error) {
      setShareStatus(error instanceof Error ? error.message : "Could not revoke link.");
    }
  }

  async function downloadInvoicePng() {
    if (!saveInvoice() || !pdfRef.current) return;
    const html2canvasModule = await import("html2canvas");
    const canvas = await html2canvasModule.default(pdfRef.current, {
      scale: invoiceExportScale(pdfRef.current),
      useCORS: true,
      backgroundColor: "#ffffff",
    });
    const link = document.createElement("a");
    link.download = `${invoiceNumber}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    void persistInvoice();
  }

  async function downloadInvoiceDocx() {
    if (!saveInvoice()) return;
    const {
      Document,
      ImageRun,
      Packer,
      Paragraph,
      ShadingType,
      Table,
      TableCell,
      TableRow,
      TextRun,
      WidthType,
    } = await import("docx");
    const accent = themeColor.slice(1).toUpperCase();
    const bodyCell = (value: string, isHeader = false) => new TableCell({
      children: [new Paragraph({ children: [new TextRun({ text: value, bold: isHeader, color: isHeader ? readableTextColor(themeColor).slice(1) : "172033", size: 18 })] })],
      ...(isHeader ? { shading: { type: ShadingType.CLEAR, fill: accent } } : {}),
    });
    const rows = [
      new TableRow({ children: ["Item / Description", "HSN/SAC", "Qty", "Unit", "Rate", "Discount", "Taxable", "GST", "Total"].map((value) => bodyCell(value, true)), tableHeader: true, cantSplit: true }),
      ...computedItems.map((item) => new TableRow({ children: [
        [item.service, item.description].filter(Boolean).join("\n") || "-",
        item.hsn || "-",
        String(item.quantity),
        item.unit || "-",
        formatCurrency(item.rate),
        `${item.discountPercent}% (${formatCurrency(item.discount)})`,
        formatCurrency(item.taxable),
        `${item.gstRate ?? gstRate}%`,
        formatCurrency(item.total),
      ].map((value) => bodyCell(value)) })),
    ];
    const children = [];

    if (logoSrc) {
      try {
        const image = new Image();
        if (!logoSrc.startsWith("data:")) image.crossOrigin = "anonymous";
        image.src = logoSrc;
        await image.decode();
        const canvas = document.createElement("canvas");
        const scale = Math.min(160 / image.naturalWidth, 90 / image.naturalHeight, 1);
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
        const base64 = canvas.toDataURL("image/png").split(",")[1];
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        children.push(new Paragraph({ children: [new ImageRun({ data: bytes, type: "png", transformation: { width: canvas.width, height: canvas.height } })] }));
      } catch {
        // The invoice remains exportable if a remote logo host blocks image access.
      }
    }

    children.push(
      new Paragraph({ children: [new TextRun({ text: documentTitle || defaultInvoiceTitle, bold: true, color: accent, size: 34 })], spacing: { after: 120 } }),
      new Paragraph({ children: [new TextRun({ text: company.name || "Your business", bold: true, color: accent, size: 26 })], spacing: { after: 180 } }),
      new Paragraph({ children: [new TextRun({ text: `Invoice No.: ${invoiceNumber}    Invoice Date: ${invoiceDate}${dueDate ? `    Due Date: ${dueDate}` : ""}`, size: 20 })], spacing: { after: 240 } }),
      new Paragraph({ children: [new TextRun({ text: "FROM", bold: true, color: accent, size: 20 })] }),
      new Paragraph([company.name, company.address, company.state, company.gstin, company.email, company.phone].filter(Boolean).join("\n")),
      new Paragraph({ children: [new TextRun({ text: "BILL TO", bold: true, color: accent, size: 20 })], spacing: { before: 160 } }),
      new Paragraph([client.name, client.address, client.state, client.gstin, client.email, client.phone, client.shippingAddress ? `Shipping address: ${client.shippingAddress}` : ""].filter(Boolean).join("\n")),
      new Paragraph({ children: [new TextRun({ text: "ITEMS", bold: true, color: accent, size: 20 })], spacing: { before: 240, after: 100 } }),
      new Table({
        rows,
        width: { size: 100, type: WidthType.PERCENTAGE },
      }),
      new Paragraph({ children: [new TextRun({ text: "TOTALS", bold: true, color: accent, size: 20 })], spacing: { before: 260, after: 100 } }),
      new Paragraph(`Subtotal: ${formatCurrency(summary.subtotal)}`),
      new Paragraph(`Discount: ${formatCurrency(summary.discount)}`),
      new Paragraph(`Taxable value: ${formatCurrency(summary.taxable)}`),
      ...(gstMode === "intra"
        ? [new Paragraph(`CGST: ${formatCurrency(summary.cgst)}`), new Paragraph(`SGST: ${formatCurrency(summary.sgst)}`)]
        : [new Paragraph(`IGST: ${formatCurrency(summary.igst)}`)]),
      new Paragraph(`Round off: ${formatCurrency(summary.roundOffAmount)}`),
      new Paragraph({ children: [new TextRun({ text: `Grand Total: ${formatCurrency(summary.grandTotal)}`, bold: true, color: accent, size: 24 })], spacing: { before: 120 } }),
      new Paragraph({ text: numberToIndianWords(summary.grandTotal), spacing: { after: 160 } }),
      new Paragraph({ children: [new TextRun({ text: "Notes / Terms", bold: true, color: accent, size: 20 })] }),
      new Paragraph(notes || "-"),
    );

    const doc = new Document({ sections: [{ properties: { page: { margin: { top: 720, right: 720, bottom: 720, left: 720 } } }, children }] });
    const blob = await Packer.toBlob(doc);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${invoiceNumber}.docx`;
    link.click();
    void persistInvoice();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function uploadInvoiceLogo(file: File | undefined) {
    setLogoUploadError("");
    if (!file) return;
    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setLogoUploadError("Choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > maxLogoBytes) {
      setLogoUploadError("Logo must be 500 KB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setTemplateLogo(reader.result);
        setTemplatePreferences((current) => ({ ...current, logoDataUrl: reader.result as string }));
      }
    };
    reader.onerror = () => setLogoUploadError("The logo could not be read. Please try another file.");
    reader.readAsDataURL(file);
  }

  function updateInvoiceTitle(value: string) {
    setDocumentTitle(value);
    setTemplatePreferences((current) => ({ ...current, documentTitle: value }));
  }

  function updateInvoiceTheme(value: string, closePicker = true) {
    if (!isHexColor(value)) return;
    setThemeColor(value);
    setTemplatePreferences((current) => ({ ...current, themeColor: value }));
    if (closePicker) setThemePickerOpen(false);
  }

  function removeInvoiceLogo() {
    setTemplateLogo("");
    setTemplatePreferences((current) => ({ ...current, logoDataUrl: "" }));
    setLogoUploadError("");
  }

  function suggestGstMode(nextCompanyGstin: string, nextClientGstin: string) {
    if (gstinPattern.test(nextCompanyGstin) && gstinPattern.test(nextClientGstin)) {
      setGstMode(nextCompanyGstin.slice(0, 2) === nextClientGstin.slice(0, 2) ? "intra" : "inter");
    }
  }

  if (!isReady || (user && loadedStorageUserId !== user.id) || (guestMode && (!guestId || loadedStorageUserId !== `guest:${guestId}`))) {
    return (
      <section className="grid min-h-screen place-items-center px-6 py-10">
        <div className="rounded-lg border border-[#d6e2f0] bg-white px-6 py-4 font-bold text-[#0b3f70] shadow-[0_18px_45px_rgba(31,73,125,0.12)]">
          Loading AAKAR invoice app...
        </div>
      </section>
    );
  }

  if (!user && !guestMode) {
    return (
      <section className="grid min-h-screen place-items-center px-6 py-10">
        <div className="w-full max-w-md rounded-lg border border-[#d6e2f0] bg-white p-5 shadow-[0_18px_45px_rgba(31,73,125,0.12)] sm:p-8">
          <div className="mb-6 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <img className="h-16 w-16 rounded-lg border border-[#d6e2f0] object-contain p-1" src={logoUrl} alt="AAKAR solutions logo" />
            <div>
              <div className="text-2xl font-bold text-[#0b3f70]">AAKAR solutions</div>
              <div className="text-sm font-bold uppercase text-[#52637a]">Invoice Login</div>
            </div>
          </div>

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

          {authMessage ? (
            <p className={`mt-4 text-sm font-bold ${authError ? "text-red-700" : "text-[#52637a]"}`}>{authMessage}</p>
          ) : null}

          <button
            className="mt-4 w-full rounded border border-[#16845b] bg-[#e6f6ef] px-4 py-3 text-left font-semibold text-[#126b4b] transition hover:bg-[#d8f1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16845b]"
            type="button"
            onClick={continueAsGuest}
          >
            <span className="block">Continue as Guest</span>
          </button>

          <div className="mt-6 border-t border-[#e2eaf3] pt-4 text-center text-xs text-[#52637a]">
            <p>&copy; 2024 AAKAR solutions. All rights reserved.</p>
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
      {guestMode && <div className="mx-auto mt-3 flex w-[min(1180px,calc(100%-16px))] flex-wrap items-center justify-between gap-2 rounded-lg border border-[#b9e4d1] bg-[#eaf8f1] px-3 py-2 text-xs text-[#185d43] sm:w-[min(1180px,calc(100%-32px))] sm:px-4 sm:text-sm lg:w-[min(1180px,calc(100%-48px))]">
        <p><strong>Guest Mode</strong> – Your data is saved only on this device. Sign in to access cloud features.{guestStorageWarning && <span className="ml-1 font-semibold text-red-700"> Browser storage is unavailable.</span>}</p>
        <button className="shrink-0 font-semibold underline underline-offset-2" type="button" onClick={leaveGuestModeForAuth}>Sign In / Create Account</button>
      </div>}
      {user && guestImportId && guestImportDismissed && <div className="mx-auto mt-3 flex w-[min(1180px,calc(100%-16px))] items-center justify-between gap-3 rounded-lg border border-[#d6e2f0] bg-white px-3 py-2 text-xs text-[#52637a] sm:w-[min(1180px,calc(100%-32px))] sm:text-sm lg:w-[min(1180px,calc(100%-48px))]">
        <span>Guest invoices and items are still available to import.</span><button className="shrink-0 font-semibold text-[#1769aa] underline underline-offset-2" type="button" onClick={() => setGuestImportDismissed(false)}>Review import</button>
      </div>}
      <nav aria-label="Workspace" className="mx-auto mt-4 flex w-[min(1180px,calc(100%-16px))] gap-1 rounded-xl border border-[#e2eaf3] bg-white p-1.5 shadow-sm sm:mt-6 sm:w-[min(1180px,calc(100%-32px))] lg:w-[min(1180px,calc(100%-48px))]">
        <button type="button" onClick={() => setActiveTab("invoices")} aria-current={activeTab === "invoices" ? "page" : undefined} className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors ${activeTab === "invoices" ? "bg-[#e6f6ef] text-[#16845b]" : "text-[#48515c] hover:bg-[#f4f6f5]"}`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M7 3.75h7l4.25 4.3v12.2H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z"/><path d="M14 3.75v4.5h4.25M8.5 12h7M8.5 15.5h7"/></svg>Invoices
        </button>
        <button type="button" onClick={() => setActiveTab("items")} aria-current={activeTab === "items" ? "page" : undefined} className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors ${activeTab === "items" ? "bg-[#e6f6ef] text-[#16845b]" : "text-[#48515c] hover:bg-[#f4f6f5]"}`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 5.5h11.5L20 10l-9.5 9.5L3.5 12.5 4 5.5Z"/><circle cx="8" cy="9" r="1"/></svg>Items
        </button>
      </nav>

      {activeTab === "items" ? (
        <main className="mx-auto my-5 w-[min(1240px,calc(100%-24px))] rounded-2xl border border-[#e4e9e7] bg-white p-4 shadow-[0_12px_35px_rgba(28,48,39,0.05)] sm:my-7 sm:w-[min(1240px,calc(100%-40px))] sm:p-7 lg:p-9">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="mb-1 text-xs font-semibold uppercase tracking-[0.08em] text-[#16845b]">Catalogue</p><h1 className="text-2xl font-semibold text-[#202824]">Items</h1><p className="mt-1 text-sm text-[#707b75]">Reusable products and services for your invoices.</p></div><button className={primaryButtonClass} type="button" onClick={() => setCatalogueDraft({ id: `catalogue-${Date.now()}`, name: "", description: "", hsn: "", unit: "unit", price: 0, gstRate: 18 })}>Add Item</button></div>
          <input className={`${inputClass} mb-5 max-w-sm`} aria-label="Search items" placeholder="Search items" value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} />
          {catalogueDraft && <form className="mb-6 grid gap-3 rounded-lg border border-[#d6e2f0] bg-[#f8fbff] p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => { event.preventDefault(); if (!catalogueDraft.name.trim()) return; persistCatalogue([...catalogue.filter((item) => item.id !== catalogueDraft.id), catalogueDraft]); setCatalogueDraft(null); }}>
            <Field label="Item name"><input className={inputClass} required value={catalogueDraft.name} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, name: e.target.value })} /></Field>
            <Field label="Description"><input className={inputClass} value={catalogueDraft.description} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, description: e.target.value })} /></Field>
            <Field label="HSN/SAC"><input className={inputClass} value={catalogueDraft.hsn} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, hsn: e.target.value })} /></Field>
            <Field label="Unit"><input className={inputClass} value={catalogueDraft.unit} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, unit: e.target.value })} /></Field>
            <Field label="Default price"><input className={inputClass} type="number" min="0" step="0.01" value={catalogueDraft.price} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, price: Number(e.target.value) })} /></Field>
            <Field label="GST rate"><select className={inputClass} value={catalogueDraft.gstRate} onChange={(e) => setCatalogueDraft({ ...catalogueDraft, gstRate: Number(e.target.value) })}>{[0, 5, 12, 18, 28].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></Field>
            <div className="flex items-end gap-2 pb-3"><button className={primaryButtonClass} type="submit">Save item</button><button className={secondaryButtonClass} type="button" onClick={() => setCatalogueDraft(null)}>Cancel</button></div>
          </form>}
          <div className="overflow-x-auto rounded-xl border border-[#e8ecea]"><table className="w-full min-w-[720px] border-collapse text-sm"><thead className="bg-[#1769c2] text-left font-semibold text-white"><tr>{["Product/Service", "Rate", "Used In", "Billed Total", "Actions"].map((label) => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{catalogue.filter((item) => `${item.name} ${item.description} ${item.hsn}`.toLowerCase().includes(itemSearch.toLowerCase())).map((item) => { const usageKey = `${item.name.trim().toLowerCase()}|${item.hsn.trim().toLowerCase()}`; const usage = catalogueUsage.get(usageKey); return <tr className="border-t border-[#edf0ee] hover:bg-[#fbfcfb]" key={item.id}><td className="p-3"><div className="font-semibold text-[#26312b]">{item.name}</div><div className="text-xs text-[#707b75]">{[item.hsn && `HSN/SAC ${item.hsn}`, item.unit].filter(Boolean).join(" · ")}</div></td><td className="p-3">{formatCurrency(item.price)} <span className="text-xs text-[#89919a]">(Fixed)</span></td><td className="p-3">{usage?.invoices.size ?? 0} invoices</td><td className="p-3 font-medium text-green-700">{formatCurrency(usage?.billedTotal ?? 0)}</td><td className="p-3"><div className="flex gap-2"><button className={secondaryButtonClass} type="button" onClick={() => { setActiveTab("invoices"); startNewInvoice(); setItems([createInvoiceItem(item)]); }}>Create Invoice</button><button className={secondaryButtonClass} type="button" onClick={() => setCatalogueDraft(item)}>Edit</button><button className={secondaryButtonClass} type="button" onClick={() => persistCatalogue(catalogue.filter((row) => row.id !== item.id))}>Delete</button></div></td></tr>; })}</tbody></table></div>
          {!catalogue.length && <p className="py-10 text-center text-sm text-[#52637a]">No saved items yet.</p>}
        </main>
      ) : editingInvoice ? (
      <main className="mx-auto my-5 w-[min(1240px,calc(100%-24px))] overflow-hidden rounded-2xl border border-[#e4e9e7] bg-white shadow-[0_12px_35px_rgba(28,48,39,0.05)] sm:my-7 sm:w-[min(1240px,calc(100%-40px))] lg:my-8 lg:w-[min(1240px,calc(100%-48px))]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e2eaf3] bg-[#fbfcfb] px-4 py-3 sm:px-6 lg:px-9">
          <div>
            <h1 className="font-semibold text-[#202824]">Invoice editor</h1>
            <p className="text-xs text-[#707b75]">Your draft is saved automatically in this browser.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={secondaryButtonClass} type="button" onClick={startNewInvoice}>New invoice</button>
            <button className={secondaryButtonClass} type="button" aria-expanded={savedInvoicesOpen} onClick={() => setSavedInvoicesOpen((open) => !open)}>
              Saved invoices ({savedInvoices.length})
            </button>
          </div>
        </div>
        {savedInvoicesOpen && <div className="border-b border-[#e2eaf3] px-4 py-4 sm:px-6 lg:px-9">
          {savedInvoices.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {savedInvoices.map((invoice) => <div className="flex min-w-0 items-center gap-2 rounded border border-[#e2e9e5] bg-white p-2" key={invoice.invoiceNumber}>
              <button className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded px-1 py-1 text-left hover:bg-[#f7f9f8]" type="button" onClick={() => openInvoice(invoice)}>
                <span className="min-w-0"><span className="block truncate font-semibold text-[#26312b]">{invoice.invoiceNumber}</span><span className="block truncate text-xs text-[#707b75]">{invoice.client.name || "Customer not set"} · {invoice.invoiceDate}</span></span>
                <span className="shrink-0 text-sm font-semibold text-[#16845b]">{formatCurrency(invoice.totals?.grandTotal ?? calculateInvoiceTotals(calculateInvoiceItems(invoice.items, invoice.gstRate), invoice.gstMode, invoice.roundOff).grandTotal)}</span>
              </button>
              <button className="grid h-9 w-9 shrink-0 place-items-center rounded text-[#7b8794] hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600" type="button" title={`Delete ${invoice.invoiceNumber}`} aria-label={`Delete saved invoice ${invoice.invoiceNumber}`} onClick={() => deleteSavedInvoice(invoice.invoiceNumber)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 4v5m4-5v5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            </div>)}
          </div> : <p className="text-sm text-[#707b75]">No saved invoices yet. Save an invoice to find it here.</p>}
        </div>}
        <div className="grid grid-cols-1 gap-0 lg:grid-cols-[minmax(0,1fr)_350px]">
        <div className="min-w-0">
        <section aria-label="Invoice setup" className="grid gap-6 border-b-4 px-4 py-5 sm:px-6 sm:py-6 lg:grid-cols-[minmax(0,1fr)_290px] lg:gap-10 lg:px-9 lg:py-7" style={{ borderColor: themeColor }}>
          <div className="grid content-start gap-5">
            <Field label="Invoice title">
              <input
                className={`${inputClass} min-h-14 bg-[#f8f9fa] text-xl font-semibold sm:text-2xl`}
                aria-label="Invoice title"
                maxLength={80}
                placeholder="Invoice"
                value={documentTitle}
                onChange={(event) => updateInvoiceTitle(event.target.value)}
              />
            </Field>
            <div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label="Open invoice color theme choices"
                  aria-expanded={themePickerOpen}
                  title="Choose invoice color theme"
                  onClick={() => setThemePickerOpen((open) => !open)}
                  className="h-8 w-8 rounded-full border-2 border-white shadow-[0_0_0_1px_#c8d0d7] ring-offset-2 transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16845b]"
                  style={{ backgroundColor: themeColor }}
                />
                <span className="text-sm font-medium text-[#52637a]">Color theme</span>
                {themePickerOpen && <div className="flex flex-wrap items-center gap-2 pl-1" aria-label="Preset invoice colors">
                  {invoiceThemePresets.map((preset) => <button
                    key={preset.color}
                    type="button"
                    aria-label={`${preset.name} theme`}
                    aria-pressed={themeColor.toLowerCase() === preset.color}
                    title={preset.name}
                    onClick={() => updateInvoiceTheme(preset.color)}
                    className={`h-7 w-7 rounded-full border-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16845b] ${themeColor.toLowerCase() === preset.color ? "border-[#202824]" : "border-white shadow-sm"}`}
                    style={{ backgroundColor: preset.color }}
                  />)}
                  <label className="inline-flex items-center gap-2 text-sm font-medium text-[#52637a]">
                    Custom
                    <input aria-label="Choose custom invoice color" className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent p-0" type="color" value={themeColor} onChange={(event) => updateInvoiceTheme(event.target.value, false)} />
                  </label>
                </div>}
              </div>
            </div>
            <div>
              <input
                id="invoice-logo-upload"
                className="peer sr-only"
                type="file"
                accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                aria-describedby={logoUploadError ? "invoice-logo-error" : undefined}
                onChange={(event) => {
                  uploadInvoiceLogo(event.currentTarget.files?.[0]);
                  event.currentTarget.value = "";
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="invoice-logo-upload" className="flex min-h-40 w-full max-w-[300px] cursor-pointer flex-col items-center justify-center gap-3 rounded border border-dashed border-[#aeb5bd] bg-[#f8f9fa] px-4 py-5 text-[#52637a] transition hover:border-[#7c8791] hover:bg-[#f3f5f6] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#16845b]">
                  {logoSrc ? <img src={logoSrc} alt="Uploaded business logo preview" className="h-20 w-36 rounded object-contain" /> : <svg aria-hidden="true" viewBox="0 0 24 24" className="h-9 w-9 text-[#6b7280]" fill="currentColor"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm-1 14H6l3.2-4.1 2.4 3.1 2.1-2.7L18 18Z" /></svg>}
                  <span>{logoSrc ? "Replace Logo" : "Upload Logo"}</span>
                </label>
                {logoSrc && <button className={secondaryButtonClass} type="button" onClick={removeInvoiceLogo}>Remove logo</button>}
              </div>
              <p className="mt-2 max-w-[300px] text-xs text-[#707b75]">PNG, JPG, or WebP · up to 500 KB</p>
              {logoUploadError && <p id="invoice-logo-error" className="mt-2 text-sm font-medium text-red-700" role="alert">{logoUploadError}</p>}
            </div>
          </div>
          <div className="grid content-start gap-3">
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
            <Field label="Due Date"><input className={inputClass} type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></Field>
          </div>
        </section>

        <section className={sectionGridClass}>
          <div className="rounded-lg border border-[#d8dfe7] bg-white p-4 shadow-sm sm:p-5">
            <SectionTitle>From</SectionTitle>
            <Field label="Business Name"><input className={inputClass} placeholder="Your business name" value={company.name ?? ""} onChange={(e) => setCompany({ ...company, name: e.target.value })} /></Field>
            <Field label="Address"><textarea className={textareaClass} value={company.address} onChange={(e) => setCompany({ ...company, address: e.target.value })} /></Field>
            <Field label="Seller State"><input className={inputClass} value={company.state ?? ""} onChange={(e) => setCompany({ ...company, state: e.target.value })} /></Field>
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

          <div className="rounded-lg border border-[#d8dfe7] bg-white p-4 shadow-sm sm:p-5">
            <SectionTitle>Bill To</SectionTitle>
            <Field label="Client Name"><input className={inputClass} value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} /></Field>
            <Field label="Address"><textarea className={textareaClass} value={client.address} onChange={(e) => setClient({ ...client, address: e.target.value })} /></Field>
            <Field label="Customer State"><input className={inputClass} value={client.state ?? ""} onChange={(e) => setClient({ ...client, state: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GSTIN"><input className={inputClass} maxLength={15} value={client.gstin} onChange={(e) => {
                const gstin = cleanGstin(e.target.value);
                setClient({ ...client, gstin });
                suggestGstMode(company.gstin, gstin);
              }} /></Field>
              <Field label="Email"><input className={inputClass} type="email" value={client.email} onChange={(e) => setClient({ ...client, email: e.target.value })} /></Field>
            </div>
            <Field label="Phone"><input className={inputClass} type="tel" autoComplete="tel" value={client.phone ?? ""} onChange={(e) => setClient({ ...client, phone: e.target.value })} /></Field>
            <Field label="Shipping Address"><textarea className={textareaClass} value={client.shippingAddress ?? ""} onChange={(e) => setClient({ ...client, shippingAddress: e.target.value })} /></Field>
          </div>
        </section>

        <section className={sectionClass}>
          <SectionTitle>Items</SectionTitle>
          <div className="overflow-hidden rounded border border-[#e1e5e9]">
            <table className="w-full table-fixed border-collapse text-sm">
              <colgroup><col className="w-[52%]" /><col className="w-[12%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col className="w-[6%]" /></colgroup>
              <thead className="text-left font-semibold" style={{ backgroundColor: themeColor, color: readableTextColor(themeColor) }}>
                <tr><th className="px-4 py-3">Item</th><th className="px-2 py-3 text-center">Qty</th><th className="px-2 py-3 text-center">Rate</th><th className="px-2 py-3 text-center">Amount</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {computedItems.map((item) => (
                  <Fragment key={item.id}>
                    <tr className="bg-[#f8f9fa]">
                      <td className="p-2 sm:p-3">
                        <input
                          className={`${inputClass} bg-white`}
                          list={`invoice-catalogue-${item.id}`}
                          aria-label={`Item ${item.number} name or description`}
                          placeholder="Item name or description"
                          value={item.service}
                          onChange={(event) => {
                            const name = event.target.value;
                            const saved = catalogue.find((entry) => entry.name === name);
                            updateItem(item.id, saved
                              ? { service: saved.name, description: saved.description, hsn: saved.hsn, unit: saved.unit, rate: saved.price, gstRate: saved.gstRate }
                              : { service: name, gstRate: undefined });
                          }}
                        />
                        <datalist id={`invoice-catalogue-${item.id}`}>
                          {catalogue.map((saved) => <option key={saved.id} value={saved.name}>{saved.description}</option>)}
                        </datalist>
                      </td>
                      <td className="p-2 sm:p-3"><input className={`${inputClass} bg-white px-2 text-center`} aria-label={`Quantity for item ${item.number}`} type="number" min={0} value={item.quantity} onChange={(event) => updateItem(item.id, { quantity: Number(event.target.value) })} /></td>
                      <td className="p-2 sm:p-3"><input className={`${inputClass} bg-white px-2 text-right`} aria-label={`Rate for item ${item.number}`} type="number" min={0} step="0.01" placeholder="₹0.00" value={item.rate === 0 ? "" : item.rate} onChange={(event) => updateItem(item.id, { rate: event.target.value === "" ? 0 : Number(event.target.value) })} /></td>
                      <td className="p-2 sm:p-3"><output aria-label={`Amount for item ${item.number}`} className="flex min-h-10 items-center justify-end rounded border border-[#e1e5e9] bg-[#f1f2f4] px-2 text-right text-[#52637a] sm:px-3">{formatCurrency(item.total)}</output></td>
                      <td className="p-1 text-center">
                        <button className="grid h-9 w-8 place-items-center rounded text-xl text-[#9aa3ad] hover:bg-white hover:text-[#344054] disabled:cursor-not-allowed disabled:opacity-40" type="button" aria-label={`Remove item ${item.number}`} disabled={items.length <= 1} onClick={() => setItems(items.filter((row) => row.id !== item.id))}>×</button>
                      </td>
                    </tr>
                    <tr className="border-b border-[#e1e5e9] bg-[#f8f9fa]">
                      <td colSpan={5} className="px-2 pb-3 sm:px-3">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <Field label="HSN/SAC"><input className={`${inputClass} bg-white`} value={item.hsn} onChange={(event) => updateItem(item.id, { hsn: event.target.value })} /></Field>
                          <Field label="Unit"><input className={`${inputClass} bg-white`} value={item.unit ?? ""} onChange={(event) => updateItem(item.id, { unit: event.target.value })} /></Field>
                          <Field label="GST %"><select className={`${inputClass} bg-white`} value={item.gstRate ?? gstRate} onChange={(event) => updateItem(item.id, { gstRate: Number(event.target.value) })}>{[0, 5, 12, 18, 28].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></Field>
                          <Field label="Discount %"><input className={`${inputClass} bg-white`} type="number" min={0} max={100} value={item.discountPercent} onChange={(event) => updateItem(item.id, { discountPercent: Number(event.target.value) })} /></Field>
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <button className={`${secondaryButtonClass} mt-4 border-[#1769aa] text-[#1769aa]`} type="button" onClick={() => setItems([...items, createInvoiceItem()])}>+ Item</button>
        </section>

        <section className="grid grid-cols-1 gap-6 border-b border-[#e2eaf3] px-4 py-5 sm:px-6 sm:py-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8 lg:px-9 lg:py-7">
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
          <SummaryCard accentColor={themeColor} gstMode={gstMode} gstRate={gstRate} summary={summary} />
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

        <section className="border-b border-[#e2eaf3] px-4 py-5 sm:px-6 sm:py-6 lg:px-9">
          <SectionTitle>Amount in Words</SectionTitle>
          <p className="font-bold text-[#33516e]">{numberToIndianWords(summary.grandTotal)}</p>
        </section>
        </div>

        <aside aria-label="Invoice actions" className="border-t border-[#e2eaf3] bg-[#f8faf9] p-4 sm:p-6 lg:border-l lg:border-t-0 lg:p-6">
          <div className="sticky top-5 space-y-4">
            <section className="rounded-lg border border-[#d8dfe7] bg-white p-4 shadow-sm">
              <h2 className="mb-3 font-semibold text-[#26312b]">Download</h2>
              <div className="grid gap-2">
                <button type="button" className={`${primaryButtonClass} w-full`} onClick={downloadInvoice}>Download PDF</button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={downloadInvoiceDocx}>Download DOCX</button>
                  <button type="button" className={secondaryButtonClass} onClick={downloadInvoicePng}>Download PNG</button>
                </div>
                <p className="text-xs text-[#707b75]">PNG exports the complete invoice as one full-length image.</p>
                <button type="button" className={`${secondaryButtonClass} w-full`} onClick={copyInvoiceDetails}>Copy details</button>
              </div>
              {copyMessage && <p role="status" className="mt-3 text-xs text-[#16845b]">{copyMessage}</p>}
            </section>
            <section className="rounded-lg border border-[#d8dfe7] bg-white p-4 shadow-sm">
              <button type="button" className={`${secondaryButtonClass} w-full`} onClick={() => { void persistInvoice(); }}>Save Invoice</button>
              {saveMessage && <p className="mt-3 text-sm font-semibold text-[#16845b]" role="status">{saveMessage}</p>}
              {cloudStatus && <p className="mt-2 text-xs text-[#52637a]" role="status">{cloudStatus}</p>}
            </section>
            <section className="rounded-lg border border-[#d8dfe7] bg-white p-4 shadow-sm">
              <div className="grid gap-2">
                <button type="button" className={`${primaryButtonClass} w-full`} onClick={() => guestMode ? setCloudStatus("Sign in to send invoice emails. WhatsApp sharing remains available in Guest Mode.") : openEmailDialog()}>Send via Email</button>
                <button type="button" className={`${secondaryButtonClass} w-full`} onClick={() => { setWhatsAppPhone(client.phone ?? ""); setWhatsAppOpen(true); }}>Send via WhatsApp</button>
                <button type="button" className={`${secondaryButtonClass} w-full`} onClick={() => guestMode ? setCloudStatus("Sign in to create secure invoice links.") : (setShareStatus(""), setShareOpen(true))}>Create share link</button>
              </div>
              <p className="mt-3 text-xs leading-5 text-[#707b75]">Email sends a PDF attachment through Resend. WhatsApp shares a PDF when supported; otherwise it downloads the PDF for manual attachment.</p>
            </section>
          </div>
        </aside>
        </div>

        <section className="px-4 py-5 sm:px-6 sm:py-6 lg:px-9 lg:py-7">
          <div className="flex flex-wrap justify-end gap-3">
            <button className={`${primaryButtonClass} w-full sm:w-auto`} type="button" onClick={downloadInvoice}>
              Download PDF
            </button>
            <button className={`${secondaryButtonClass} w-full sm:w-auto`} type="button" onClick={guestMode ? leaveGuestModeForAuth : logout}>
              {guestMode ? "Sign In / Create Account" : "Logout"}
            </button>
          </div>
        </section>
      </main>
      ) : (
        <main className="mx-auto my-5 w-[min(1240px,calc(100%-24px))] rounded-2xl border border-[#e4e9e7] bg-white p-4 shadow-[0_12px_35px_rgba(28,48,39,0.05)] sm:my-7 sm:w-[min(1240px,calc(100%-40px))] sm:p-7 lg:p-9">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="mb-1 text-xs font-semibold uppercase tracking-[0.08em] text-[#16845b]">Workspace</p><h1 className="text-2xl font-semibold text-[#202824]">Invoices</h1><p className="mt-1 text-sm text-[#707b75]">Create and manage invoices for your business.</p></div><button className={primaryButtonClass} type="button" onClick={startNewInvoice}>New Invoice</button></div>
          <input className={`${inputClass} mb-5 max-w-sm`} aria-label="Search invoices" placeholder="Search by invoice or customer" value={invoiceSearch} onChange={(e) => setInvoiceSearch(e.target.value)} />
          {savedInvoices.filter((invoice) => `${invoice.invoiceNumber} ${invoice.client.name}`.toLowerCase().includes(invoiceSearch.toLowerCase())).length ? <div className="overflow-x-auto rounded-xl border border-[#e8ecea]"><table className="w-full min-w-[600px] border-collapse text-sm"><thead className="bg-[#f7f9f8] text-left text-xs uppercase text-[#65716b]"><tr><th className="p-3">Invoice</th><th className="p-3">Customer</th><th className="p-3">Date</th><th className="p-3">Total</th><th className="p-3">Action</th></tr></thead><tbody>{savedInvoices.filter((invoice) => `${invoice.invoiceNumber} ${invoice.client.name}`.toLowerCase().includes(invoiceSearch.toLowerCase())).map((invoice) => <tr className="border-t border-[#edf0ee] hover:bg-[#fbfcfb]" key={invoice.invoiceNumber}><td className="p-3 font-semibold">{invoice.invoiceNumber}</td><td className="p-3">{invoice.client.name}</td><td className="p-3">{invoice.invoiceDate}</td><td className="p-3 font-semibold">{formatCurrency(invoice.totals?.grandTotal ?? calculateInvoiceTotals(calculateInvoiceItems(invoice.items, invoice.gstRate), invoice.gstMode, invoice.roundOff).grandTotal)}</td><td className="p-3"><button className={secondaryButtonClass} type="button" onClick={() => openInvoice(invoice)}>Edit</button></td></tr>)}</tbody></table></div> : <div className="rounded-xl border border-dashed border-[#dce5df] px-5 py-14 text-center"><div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-[#e6f6ef] text-[#16845b]"><span aria-hidden="true">▤</span></div><h2 className="font-semibold text-[#26312b]">{invoiceSearch ? "No matching invoices" : "Start your invoice list"}</h2><p className="mt-1 text-sm text-[#707b75]">{invoiceSearch ? "Try another invoice number or customer name." : "Create an invoice to keep a copy in this browser."}</p>{!invoiceSearch && <button className={`${primaryButtonClass} mt-4`} type="button" onClick={startNewInvoice}>Create your first invoice</button>}</div>}
        </main>
      )}

      {emailOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation">
        <form className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="invoice-email-title" onSubmit={sendInvoiceEmail}>
          <div className="mb-4 flex items-center justify-between gap-3"><h2 id="invoice-email-title" className="text-lg font-semibold">Email invoice PDF</h2><button className={secondaryButtonClass} type="button" onClick={() => setEmailOpen(false)}>Close</button></div>
          <div className="grid gap-3"><Field label="Recipient email"><input className={inputClass} type="email" required value={emailTo} onChange={(event) => setEmailTo(event.target.value)} /></Field><Field label="Subject"><input className={inputClass} required maxLength={180} value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} /></Field><Field label="Message"><textarea className={textareaClass} value={emailBody} onChange={(event) => setEmailBody(event.target.value)} /></Field></div>
          <p className="mt-3 text-xs text-slate-500">The generated PDF is attached. Sending requires configured Resend credentials and a verified sender.</p>
          {emailStatus && <p className="mt-3 text-sm" role="status">{emailStatus}</p>}
          <button className={`${primaryButtonClass} mt-4 w-full`} type="submit" disabled={emailBusy}>{emailBusy ? "Sending..." : "Send invoice"}</button>
        </form>
      </div>}

      {whatsAppOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation">
        <section className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="invoice-whatsapp-title">
          <div className="mb-4 flex items-center justify-between gap-3"><h2 id="invoice-whatsapp-title" className="text-lg font-semibold">Share invoice on WhatsApp</h2><button className={secondaryButtonClass} type="button" onClick={() => setWhatsAppOpen(false)}>Close</button></div>
          <Field label="Recipient phone (include country code)"><input className={inputClass} type="tel" autoComplete="tel" placeholder="91XXXXXXXXXX" value={whatsAppPhone} onChange={(event) => setWhatsAppPhone(event.target.value)} /></Field>
          <p className="mt-3 text-xs text-slate-500">If this browser cannot share files, the PDF will download and WhatsApp will open. Attach the downloaded file manually.</p>
          <button className={`${primaryButtonClass} mt-4 w-full`} type="button" onClick={() => { void sendInvoiceWhatsApp(); }}>Prepare PDF and open WhatsApp</button>
        </section>
      </div>}

      {shareOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation">
        <section className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="invoice-share-title">
          <div className="mb-4 flex items-center justify-between gap-3"><h2 id="invoice-share-title" className="text-lg font-semibold">Share invoice securely</h2><button className={secondaryButtonClass} type="button" onClick={() => setShareOpen(false)}>Close</button></div>
          <p className="mb-3 text-sm text-slate-600">Anyone with this link can view the invoice. The link is read-only and can be revoked.</p>
          <Field label="Link expiration"><select className={inputClass} value={shareExpiry} onChange={(event) => setShareExpiry(event.target.value)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">365 days</option><option value="never">Never</option></select></Field>
          <button className={`${primaryButtonClass} mt-4 w-full`} type="button" onClick={() => { void createShareLink(); }}>Create link</button>
          {shareUrl && <div className="mt-3 flex gap-2"><input className={inputClass} aria-label="Invoice share link" readOnly value={shareUrl} /><button className={secondaryButtonClass} type="button" onClick={() => { void navigator.clipboard.writeText(shareUrl).then(() => setShareStatus("Link copied."), () => setShareStatus("Could not copy link.")); }}>Copy</button></div>}
          <button className={`${secondaryButtonClass} mt-2 w-full`} type="button" onClick={() => { void revokeShareLink(); }}>Revoke active link</button>
          {shareStatus && <p className="mt-3 text-sm" role="status">{shareStatus}</p>}
        </section>
      </div>}

      {guestImportId && !guestImportDismissed && user && storageReady && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation">
        <section className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="guest-import-title">
          <h2 id="guest-import-title" className="text-lg font-semibold">Import your guest data?</h2>
          <p className="mt-2 text-sm text-slate-600">Copy saved guest invoices and catalogue items into this account. Existing account invoices are not overwritten; duplicate invoice numbers are skipped. Your guest data stays on this device.</p>
          {guestImportMessage && <p className="mt-3 text-sm text-slate-700" role="status">{guestImportMessage}</p>}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button className={secondaryButtonClass} type="button" disabled={guestImportBusy} onClick={() => setGuestImportDismissed(true)}>Not now</button>
            <button className={primaryButtonClass} type="button" disabled={guestImportBusy} onClick={() => { void importGuestData(); }}>{guestImportBusy ? "Importing..." : "Import guest data"}</button>
          </div>
        </section>
      </div>}

      <PdfPreview
        refElement={pdfRef}
        company={company}
        client={client}
        computedItems={computedItems}
        gstMode={gstMode}
        gstRate={gstRate}
        invoiceDate={invoiceDate}
        dueDate={dueDate}
        invoiceNumber={invoiceNumber}
        documentTitle={documentTitle || defaultInvoiceTitle}
        themeColor={themeColor}
        logoSrc={logoSrc}
        notes={notes}
        summary={summary}
      />
    </>
  );
}

const inputClass = "min-w-0 w-full rounded border border-[#c8d6e6] bg-white px-3 py-2 text-[#172033] outline-none focus:border-[#1769aa] focus:ring-4 focus:ring-[#1769aa]/10";
const textareaClass = `${inputClass} min-h-24 resize-y`;
const sectionClass = "border-b border-[#e2eaf3] px-4 py-5 sm:px-6 sm:py-6 lg:px-9 lg:py-7";
const sectionGridClass = `${sectionClass} grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8`;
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
  return <h2 className="mb-4 text-base font-bold text-[#0b3f70] sm:text-lg">{children}</h2>;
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
  accentColor = "#1769aa",
  gstMode,
  gstRate,
  summary,
}: {
  accentColor?: string;
  gstMode: GstMode;
  gstRate: number;
  summary: ReturnType<typeof useInvoiceSummaryShape>;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-[#d6e2f0] text-sm">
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
      <SummaryRow label="Grand Total" value={formatCurrency(summary.grandTotal)} total accentColor={accentColor} />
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

function SummaryRow({ accentColor, label, total, value }: { accentColor?: string; label: string; total?: boolean; value: string }) {
  return (
    <p className={`flex justify-between gap-6 border-b border-[#e2eaf3] px-4 py-3 last:border-b-0 ${total ? "font-bold text-white" : ""}`} style={total && accentColor ? { backgroundColor: accentColor } : undefined}>
      <span>{label}</span>
      <span className="font-bold">{value}</span>
    </p>
  );
}

function PdfPreview({
  client,
  company,
  computedItems,
  documentTitle,
  gstMode,
  gstRate,
  invoiceDate,
  dueDate,
  invoiceNumber,
  logoSrc,
  notes,
  refElement,
  summary,
  themeColor,
}: {
  client: Client;
  company: Company;
  computedItems: Array<LineItem & { number: number; gross: number; discount: number; taxable: number; gstAmount: number; total: number }>;
  gstMode: GstMode;
  gstRate: number;
  invoiceDate: string;
  dueDate: string;
  invoiceNumber: string;
  documentTitle: string;
  themeColor: string;
  logoSrc: string;
  notes: string;
  refElement: React.RefObject<HTMLDivElement | null>;
  summary: ReturnType<typeof useInvoiceSummaryShape>;
}) {
  return (
    <div
      ref={refElement}
      className="fixed -left-[9999px] top-0 w-[860px] origin-top-left scale-[0.92] bg-white p-7 text-[#172033]"
    >
      <div className="flex justify-between gap-8 border-b-4 pb-6" style={{ borderColor: themeColor }}>
        <div className="flex items-center gap-4">
          {logoSrc ? <img className="h-20 w-20 rounded-lg border border-[#d6e2f0] object-contain p-1" src={logoSrc} alt={`${company.name || "Business"} logo`} /> : <div className="grid h-20 w-20 place-items-center rounded-lg border border-[#d6e2f0] bg-[#e6f6ef] text-2xl font-bold text-[#16845b]">{(company.name || "B").slice(0, 1).toUpperCase()}</div>}
          <div>
            <div className="text-2xl font-bold" style={{ color: themeColor }}>{company.name || "Your business"}</div>
            <div className="text-sm font-bold uppercase" style={{ color: themeColor }}>{documentTitle}</div>
          </div>
        </div>
        <div className="text-right">
          <p><strong>Invoice No.</strong><br />{invoiceNumber}</p>
          <p className="mt-2"><strong>Invoice Date</strong><br />{invoiceDate}</p>
          {dueDate && <p className="mt-2"><strong>Due Date</strong><br />{dueDate}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-7 border-b border-[#e2eaf3] py-6">
        <PdfDetails accentColor={themeColor} title="Seller Details" rows={[
          ["Business Name", company.name || "-"],
          ["Address", company.address || "-"],
          ["State", company.state || "-"],
          ["GSTIN", company.gstin || "-"],
          ["Contact", [company.email, company.phone].filter(Boolean).join(" | ") || "-"],
        ]} />
        <PdfDetails accentColor={themeColor} title="Client Details" rows={[
          ["Client Name", client.name || "-"],
          ["Address", client.address || "-"],
          ["State", client.state || "-"],
          ["GSTIN", client.gstin || "-"],
          ["Email", client.email || "-"],
          ["Phone", client.phone || "-"],
          ["Shipping Address", client.shippingAddress || "-"],
        ]} />
      </div>

      <div className="border-b border-[#e2eaf3] py-6">
        <h2 className="mb-4 text-lg font-bold" style={{ color: themeColor }}>Line Items</h2>
        <table className="w-full border-collapse text-xs">
          <thead className="text-left uppercase" style={{ backgroundColor: themeColor, color: readableTextColor(themeColor) }}>
            <tr>{["#", "Service", "HSN/SAC", "Qty", "Unit", "Rate", "GST %", "Disc", "Taxable", "GST", "Total"].map((head) => <th className="p-2" key={head}>{head}</th>)}</tr>
          </thead>
          <tbody>
            {computedItems.map((item) => (
              <tr key={item.id}>
                <td className="border-b border-[#e2eaf3] p-2">{item.number}</td>
                <td className="border-b border-[#e2eaf3] p-2"><div className="font-semibold">{item.service || "-"}</div>{item.description && <div className="mt-0.5 whitespace-pre-wrap text-[10px] text-[#52637a]">{item.description}</div>}</td>
                <td className="border-b border-[#e2eaf3] p-2">{item.hsn || "-"}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{item.quantity}</td>
                <td className="border-b border-[#e2eaf3] p-2">{item.unit || "-"}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.rate)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{item.gstRate ?? gstRate}%</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{item.discountPercent}%</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.taxable)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.gstAmount)}</td>
                <td className="border-b border-[#e2eaf3] p-2 text-right">{formatCurrency(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

        <div className="grid grid-cols-2 gap-5 pt-5">
        <PdfDetails accentColor={themeColor} title="Payment & Terms" rows={[
          ["GST Rate", `${gstRate}%`],
          ["Amount in Words", numberToIndianWords(summary.grandTotal)],
          ["Bank Details", company.bank || "-"],
          ["Notes / Terms", notes || "-"],
        ]} />
        <SummaryCard accentColor={themeColor} gstMode={gstMode} gstRate={gstRate} summary={summary} />
      </div>
    </div>
  );
}

function getFriendlyAuthError(message: string, fallback: string) {
  const normalized = message.toLowerCase();

  if (normalized.includes("invalid login credentials")) {
    return "Invalid email or password. Please check and try again.";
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

function PdfDetails({ accentColor = "#0b3f70", rows, title }: { accentColor?: string; rows: Array<[string, string]>; title: string }) {
  return (
    <div>
      <h2 className="mb-3 text-base font-bold" style={{ color: accentColor }}>{title}</h2>
      {rows.map(([label, value]) => (
        <div className="mb-2" key={label}>
          <div className="text-[11px] font-bold uppercase text-[#52637a]">{label}</div>
          <div className="whitespace-pre-wrap">{value}</div>
        </div>
      ))}
    </div>
  );
}
