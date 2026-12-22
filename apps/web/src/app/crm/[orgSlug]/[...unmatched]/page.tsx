import { notFound } from "next/navigation";
import { titleMetadata } from "@/lib/page-language";

export const generateMetadata = titleMetadata("shell.pageNotFound");

export default function UnmatchedOrganizationPage() {
  notFound();
}
