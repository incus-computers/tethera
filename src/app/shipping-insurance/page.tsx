import { PolicyDocumentView } from "@/components/storefront/PolicyDocumentView";
import { getStorefrontProfile } from "@/lib/storefront/profile";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  const profile = getStorefrontProfile();
  return {
    title: `${profile.documents.insurance.en.title} | Incus Computers`,
    robots: { index: profile.status === "published", follow: true },
  };
}

export default function ShippingInsurancePage() {
  return <PolicyDocumentView profile={getStorefrontProfile()} policy="insurance" />;
}
