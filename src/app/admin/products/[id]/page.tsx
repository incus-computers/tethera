"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AdminProductEditor } from "@/components/admin/AdminProductEditor";
import type { Product } from "@/lib/db/types";

type ProductDetails = {
  product: Product;
  canEdit: boolean;
  canReadStock: boolean;
  canAdjustStock: boolean;
};

function ProductPage({ id }: { id: string }) {
  const [details, setDetails] = useState<ProductDetails | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/admin/products?id=${encodeURIComponent(id)}`, {
          cache: "no-store", signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(response.status === 401 ? "Sign in to Admin to open this product." : data.detail || data.error || "Could not load this product.");
        }
        setDetails(data);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load this product.");
      }
    }
    void load();
    return () => controller.abort();
  }, [id]);

  if (details) return <AdminProductEditor {...details} />;
  return <main className="min-h-screen bg-[#0A0B0E] p-8 text-white">
    <Link href="/admin?tab=products" className="text-[#37baf2] hover:underline">Back to Products &amp; Stock</Link>
    {error ? <p role="alert" className="mt-5 text-rose-300">{error}</p> : <p role="status" className="mt-5">Loading product…</p>}
  </main>;
}

export default function AdminProductPage() {
  const { id } = useParams<{ id: string }>();
  return <ProductPage key={id} id={id} />;
}
