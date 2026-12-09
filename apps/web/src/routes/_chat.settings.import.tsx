import { createFileRoute } from "@tanstack/react-router";
import { DataImportSettings } from "../components/settings/DataImportSettings";
export const Route = createFileRoute("/_chat/settings/import")({ component: DataImportSettings });
