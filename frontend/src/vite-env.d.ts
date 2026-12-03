/// <reference types="vite/client" />

interface ViteTypeOptions {
  // Reading an env variable that is not declared in ImportMetaEnv is a type error.
  strictImportMetaEnv: unknown
}

interface ImportMetaEnv {
  /** Origin of the Siaga API, for example https://api.example.org. Unset or empty means same origin. */
  readonly VITE_API_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
