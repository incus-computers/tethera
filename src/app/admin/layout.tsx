import { AdminThemeProvider } from "@/components/admin/AdminTheme";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AdminThemeProvider>{children}</AdminThemeProvider>;
}
