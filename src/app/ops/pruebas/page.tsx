import { notFound } from "next/navigation";
import { isGoogleMapsServerKeyConfigured } from "@/lib/geo/config";
import {
  isTestPanelEnabled,
  isTestPanelOperator,
  TEST_PASSENGER_PHONES,
  testPanelMapsBrowserKey,
} from "@/lib/test-panel/guard";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { IBAGUE_TEST_PLACES } from "@/lib/test-panel/places";
import { PruebasDashboard } from "@/app/ops/pruebas/pruebas-dashboard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Panel de Pruebas (staging) | WhatXia Ops" };

export default async function OpsPruebasPage() {
  // Fuera de staging la página no existe. La sesión la exige ops/layout.tsx
  // y cada acción del servidor la vuelve a comprobar.
  if (!isTestPanelEnabled()) notFound();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isTestPanelOperator(user)) notFound();
  return (
    <PruebasDashboard
      places={[...IBAGUE_TEST_PLACES]}
      phones={[...TEST_PASSENGER_PHONES]}
      mapsKey={testPanelMapsBrowserKey()}
      routesConfigured={isGoogleMapsServerKeyConfigured()}
    />
  );
}
