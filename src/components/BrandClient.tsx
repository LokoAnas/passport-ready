"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import type { BatteryModel, Org } from "@/domain/types";
import { postJson, usePoll } from "./api";
import { Button, Card, Empty, Input } from "./ui";

export function BrandClient({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = use(params);
  const router = useRouter();
  const { data, error } = usePoll<{ org: Org; models: BatteryModel[] }>(`/api/orgs/${slug}/models`, { slowMs: 15000 });
  const [name, setName] = useState("");
  const [supplier, setSupplier] = useState("");
  const [invoice, setInvoice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const go = async (kind: string, fn: () => Promise<string>) => {
    setBusy(kind);
    setErr(null);
    try {
      router.push(`/brand/${slug}/models/${await fn()}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  };

  if (error && !data) return <p className="text-bad">{error}</p>;
  return (
    <div className="space-y-5">
      <div>
        <p className="text-[12px] text-ink-3">Brand / economic operator</p>
        <h1 className="text-2xl font-semibold tracking-tight">{data?.org.name ?? slug}</h1>
        {data?.org.legal_name && <p className="text-sm text-ink-2">{data.org.legal_name}{data.org.address ? ` · ${data.org.address}` : ""}</p>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="New battery model from documents">
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Trekking 500 Wh rack battery" />
            <Button disabled={name.trim().length < 2} busy={busy === "new"} onClick={() => go("new", async () => (await postJson<{ model: { id: string } }>(`/api/orgs/${slug}/models`, { name })).model.id)}>Create</Button>
          </div>
          <p className="mt-2 text-[12px] text-ink-3">Then attach PDFs in the Documents tab and run the pipeline.</p>
        </Card>
        <Card title="New battery model from the network">
          <div className="space-y-2">
            <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Supplier, e.g. Greenway" />
            <Input value={invoice} onChange={(e) => setInvoice(e.target.value)} placeholder="Invoice line, e.g. Akku 36V 16Ah 576Wh" />
            <Button disabled={supplier.trim().length < 2} busy={busy === "pre"} onClick={() => go("pre", async () => (await postJson<{ modelId: string }>("/api/prefill", { orgSlug: slug, supplierQuery: supplier, invoiceLine: invoice })).modelId)}>Pre-fill from network</Button>
          </div>
        </Card>
      </div>
      {err && <p className="text-sm text-bad">{err}</p>}
      <Card title="Battery models">
        {!data ? <p className="text-sm text-ink-3">Loading…</p> : !data.models.length ? <Empty>No models yet.</Empty> : (
          <ul className="divide-y divide-line">
            {data.models.map((m) => (
              <li key={m.id}>
                <Link href={`/brand/${slug}/models/${m.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:text-accent">
                  <span className="font-medium">{m.name}</span>
                  <span className="text-[12px] text-ink-3">{new Date(m.created_at).toLocaleString()}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
