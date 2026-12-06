import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    "name": "pf-deploy-test",
    "compatibilityDate": "2026-10-01",
    "observability": {
      "enabled": true
    }
  }
});
