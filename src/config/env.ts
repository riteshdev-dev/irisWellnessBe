import "dotenv/config";

export type OtpProvider = "console" | "email" | "sms" | "both";
export type StorageProvider = "local" | "s3";

const OTP_PROVIDERS: readonly OtpProvider[] = ["console", "email", "sms", "both"];
const STORAGE_PROVIDERS: readonly StorageProvider[] = ["local", "s3"];

export interface AppEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  clientOrigin: string;
  clientOrigins: string[];
  jwtSecret: string;
  jwtExpiresIn: string;
  otpProvider: OtpProvider;
  otpExpiresMinutes: number;
  otpMaxAttempts: number;
  otpResendCooldownSeconds: number;
  bcryptRounds: number;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  };
  twilio: {
    accountSid: string;
    authToken: string;
    fromNumber: string;
  };
  storage: {
    provider: StorageProvider;
    awsRegion: string;
    s3Bucket: string;
    urlExpiresSeconds: number;
  };
  passportMaxBytes: number;
  enforceProfileCompletionForExistingUsers: boolean;
}

function readNumber(name: string, fallback: number, max = 10_000): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new Error(`${name} must be a positive integer up to ${max}`);
  }

  return value;
}

function parseOrigins(): string[] {
  const primary = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";
  const website = process.env.WEBSITE_ORIGIN ?? "http://localhost:5174";
  const extras = (process.env.CLIENT_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return [...new Set([primary, website, ...extras])];
}

function readProvider(): OtpProvider {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const raw = process.env.OTP_PROVIDER ?? (nodeEnv === "production" ? "" : "console");

  if (!OTP_PROVIDERS.includes(raw as OtpProvider)) {
    throw new Error("OTP_PROVIDER must be one of: console, email, sms, both");
  }

  return raw as OtpProvider;
}

function readStorageProvider(): StorageProvider {
  const raw = (process.env.STORAGE_PROVIDER ?? "local").trim().toLowerCase();
  if (!STORAGE_PROVIDERS.includes(raw as StorageProvider)) {
    throw new Error("STORAGE_PROVIDER must be one of: local, s3");
  }
  return raw as StorageProvider;
}

export function loadEnv(): AppEnv {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const jwtSecret = process.env.JWT_SECRET ?? "";

  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must be set to a random string of at least 32 characters");
  }

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    port: readNumber("PORT", 5000, 65535),
    clientOrigin: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
    clientOrigins: parseOrigins(),
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "12h",
    otpProvider: readProvider(),
    otpExpiresMinutes: readNumber("OTP_EXPIRES_MINUTES", 5, 60),
    otpMaxAttempts: readNumber("OTP_MAX_ATTEMPTS", 5, 10),
    otpResendCooldownSeconds: readNumber("OTP_RESEND_COOLDOWN_SECONDS", 60, 3600),
    bcryptRounds: readNumber("BCRYPT_ROUNDS", 10, 15),
    smtp: {
      host: process.env.SMTP_HOST ?? "",
      port: readNumber("SMTP_PORT", 587, 65535),
      secure: process.env.SMTP_SECURE === "true",
      user: process.env.SMTP_USER ?? "",
      pass: process.env.SMTP_PASS ?? "",
      from: process.env.SMTP_FROM ?? "",
    },
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
      authToken: process.env.TWILIO_AUTH_TOKEN ?? "",
      fromNumber: process.env.TWILIO_FROM_NUMBER ?? "",
    },
    storage: {
      provider: readStorageProvider(),
      awsRegion: (process.env.AWS_REGION ?? "ap-south-1").trim() || "ap-south-1",
      s3Bucket: (process.env.AWS_S3_BUCKET ?? "").trim(),
      urlExpiresSeconds: readNumber("S3_URL_EXPIRES_SECONDS", 300, 86400),
    },
    passportMaxBytes: Number(process.env.PASSPORT_MAX_BYTES) || 5 * 1024 * 1024,
    enforceProfileCompletionForExistingUsers: process.env.ENFORCE_PROFILE_COMPLETION_ALL_USERS === "true",
  };
}

let cached: AppEnv | undefined;

export function env(): AppEnv {
  cached ??= loadEnv();
  return cached;
}

export function assertEnv(): void {
  const config = env();

  if (!process.env.DB_HOST || !process.env.DB_NAME || !process.env.DB_USER) {
    throw new Error("DB_HOST, DB_NAME, and DB_USER must be set");
  }

  if (config.isProduction && config.otpProvider === "console") {
    throw new Error("OTP_PROVIDER=console cannot be used when NODE_ENV=production");
  }

  if (config.isProduction) {
    for (const origin of config.clientOrigins) {
      if (!origin.startsWith("https://") || origin.includes("localhost")) {
        throw new Error(`Production client origins must be https and not localhost: ${origin}`);
      }
    }
  }

  const needsEmail = config.otpProvider === "email" || config.otpProvider === "both";
  const needsSms = config.otpProvider === "sms" || config.otpProvider === "both";
  if (config.isProduction && needsEmail && (!config.smtp.host || !config.smtp.from)) {
    throw new Error("SMTP_HOST and SMTP_FROM are required when OTP_PROVIDER sends email");
  }
  if (config.isProduction && needsSms && (!config.twilio.accountSid || !config.twilio.authToken || !config.twilio.fromNumber)) {
    throw new Error("TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER are required when OTP_PROVIDER sends SMS");
  }

  if (config.storage.provider === "s3" && !config.storage.s3Bucket) {
    throw new Error("AWS_S3_BUCKET must be set when STORAGE_PROVIDER=s3");
  }
}
