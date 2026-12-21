import { supabasePublishableKey, supabaseUrl } from "./config.js";

const sdkUrl =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";
const sdkIntegrity =
  "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p";

export const configured =
  /^sb_publishable_[a-z\d_-]+$/i.test(supabasePublishableKey) &&
  /^https:\/\/[a-z\d-]+\.supabase\.co\/?$/i.test(supabaseUrl);
let startup;

async function createClient() {
  const script = document.createElement("script");
  script.src = sdkUrl;
  script.integrity = sdkIntegrity;
  script.crossOrigin = "anonymous";
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () =>
      reject(
        new Error(
          "Could not load sign-in services. Check your connection and reload.",
        ),
      );
    document.head.append(script);
  });

  return window.supabase.createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: "personal-tools-supabase-auth",
    },
  });
}

export function authClient() {
  return (startup ??= createClient());
}
