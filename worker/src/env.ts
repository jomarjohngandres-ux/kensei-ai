export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;      // secret
  KEY_ENCRYPTION_SECRET: string;          // secret, >= 32 random chars; encrypts user API keys
  ALLOWED_ORIGINS: string;                // comma-separated, e.g. https://jomarjohngandres-ux.github.io
  APP_URL?: string;                       // deployed frontend URL, used for /version.json verification
  GITHUB_TOKEN?: string;                  // secret, fine-grained PAT: contents+pull requests+actions on the repo
  GITHUB_REPO?: string;                   // owner/name
  DEPLOY_HOOK_SECRET?: string;            // secret shared with GitHub Actions
  GMAIL_CLIENT_ID?: string;               // secret
  GMAIL_CLIENT_SECRET?: string;           // secret
  GMAIL_REFRESH_TOKEN?: string;           // secret (OAuth refresh token for the master admin's Gmail, scope gmail.send)
  MASTER_ADMIN_EMAIL: string;             // display + notification recipient only. Role comes from the database.
  // Optional platform keys (owner pays). Users can always bring their own instead.
  OPENAI_API_KEY?: string; GROQ_API_KEY?: string; OPENROUTER_API_KEY?: string; GEMINI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string; MISTRAL_API_KEY?: string; TOGETHER_API_KEY?: string;
}
