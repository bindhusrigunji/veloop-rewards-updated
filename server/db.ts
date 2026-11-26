import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoMemoryServer: MongoMemoryServer | null = null;

export type DBErrorCategory =
  | 'MISSING_CONFIG'
  | 'PLACEHOLDER_SECRET'
  | 'INVALID_URI_FORMAT'
  | 'AUTH_FAILED'
  | 'DNS_OR_NETWORK'
  | 'IP_ALLOWLIST_OR_TIMEOUT'
  | 'UNKNOWN';

export type MongoEnvVarName = 'MONGODB_URI' | 'MONGODB_URL';

export interface DBStatus {
  mode: 'atlas' | 'embedded';
  connected: boolean;
  persistent: boolean;
  dataClassification:
    | 'CONFIGURED_EXTERNAL_DB'
    | 'SIMULATED_SANDBOX_FALLBACK'
    | 'ATLAS_CONNECTION_FAILED';
  envSource: MongoEnvVarName | 'NONE';
  configuredEnvVars: MongoEnvVarName[];
  duplicateEnvVarsDetected: boolean;
  uriHost?: string;
  uriDatabase?: string;
  authSource?: string;
  uriMasked: string;
  error?: string;
  errorCategory?: DBErrorCategory;
  diagnosticHint?: string;
  whitelistNotice?: string;
  supportsTransactions?: boolean;
}

export interface ResolvedMongoEnv {
  uri?: string;
  envSource: MongoEnvVarName | 'NONE';
  configuredEnvVars: MongoEnvVarName[];
  duplicateEnvVarsDetected: boolean;
  hadWrappingQuotes: boolean;
}

export interface MongoUriDiagnostics {
  schemeValid: boolean;
  hasUnencodedAtInCredentials: boolean;
  uriHost?: string;
  uriDatabase?: string;
  authSource?: string;
}

let dbStatus: DBStatus = {
  mode: 'embedded',
  connected: false,
  persistent: false,
  dataClassification: 'SIMULATED_SANDBOX_FALLBACK',
  envSource: 'NONE',
  configuredEnvVars: [],
  duplicateEnvVarsDetected: false,
  uriMasked: '',
  supportsTransactions: false
};

let connectionListenersRegistered = false;

function ensureConnectionListeners(): void {
  if (connectionListenersRegistered) return;
  connectionListenersRegistered = true;

  mongoose.connection.on('disconnected', () => {
    dbStatus.connected = false;
    dbStatus.persistent = false;
  });

  mongoose.connection.on('reconnected', () => {
    dbStatus.connected = true;
    dbStatus.persistent = dbStatus.mode === 'atlas';
  });
}

async function detectReplicaSetTransactions(): Promise<boolean> {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      return false;
    }
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    return Boolean(hello?.setName || hello?.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

export function normalizeMongoEnvValue(
  raw: string | undefined
): { value?: string; hadWrappingQuotes: boolean } {
  if (typeof raw !== 'string') return { hadWrappingQuotes: false };
  const trimmed = raw.trim();
  if (!trimmed) return { hadWrappingQuotes: false };

  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    const unwrapped = trimmed.slice(1, -1).trim();
    return {
      value: unwrapped.length > 0 ? unwrapped : undefined,
      hadWrappingQuotes: true
    };
  }

  return { value: trimmed, hadWrappingQuotes: false };
}

export function resolveMongoEnvConfig(env: NodeJS.ProcessEnv = process.env): ResolvedMongoEnv {
  const uriCandidate = normalizeMongoEnvValue(env.MONGODB_URI);
  const urlCandidate = normalizeMongoEnvValue(env.MONGODB_URL);

  const configuredEnvVars: MongoEnvVarName[] = [];
  if (uriCandidate.value) configuredEnvVars.push('MONGODB_URI');
  if (urlCandidate.value) configuredEnvVars.push('MONGODB_URL');

  const duplicateEnvVarsDetected = configuredEnvVars.length > 1;

  // Prefer canonical MONGODB_URI over legacy MONGODB_URL when both exist
  if (uriCandidate.value) {
    return {
      uri: uriCandidate.value,
      envSource: 'MONGODB_URI',
      configuredEnvVars,
      duplicateEnvVarsDetected,
      hadWrappingQuotes: uriCandidate.hadWrappingQuotes
    };
  }

  if (urlCandidate.value) {
    return {
      uri: urlCandidate.value,
      envSource: 'MONGODB_URL',
      configuredEnvVars,
      duplicateEnvVarsDetected: false,
      hadWrappingQuotes: urlCandidate.hadWrappingQuotes
    };
  }

  return {
    uri: undefined,
    envSource: 'NONE',
    configuredEnvVars: [],
    duplicateEnvVarsDetected: false,
    hadWrappingQuotes: false
  };
}

export function maskMongoUri(rawUri: string): string {
  const trimmed = (rawUri || '').trim();
  if (!trimmed) return '';

  const schemeIdx = trimmed.indexOf('://');
  if (schemeIdx !== -1) {
    const scheme = trimmed.slice(0, schemeIdx + 3);
    const afterScheme = trimmed.slice(schemeIdx + 3);
    const pathOrQueryIdx = afterScheme.search(/[/?]/);
    const authority = pathOrQueryIdx === -1 ? afterScheme : afterScheme.slice(0, pathOrQueryIdx);
    const rest = pathOrQueryIdx === -1 ? '' : afterScheme.slice(pathOrQueryIdx);

    const lastAtIdx = authority.lastIndexOf('@');
    if (lastAtIdx !== -1) {
      const userInfo = authority.slice(0, lastAtIdx);
      const host = authority.slice(lastAtIdx + 1);
      const colonIdx = userInfo.indexOf(':');
      const userPart = colonIdx !== -1 ? `${userInfo.slice(0, colonIdx)}:` : '';
      return `${scheme}${userPart}****@${host}${rest}`;
    }

    return `${scheme}${authority}${rest}`;
  }

  return trimmed.replace(/\/\/([^:/?#]+):(.+)@([^/?#]+)/g, '//$1:****@$3');
}

export function inspectMongoUri(rawUri: string): MongoUriDiagnostics {
  const trimmed = (rawUri || '').trim();
  const schemeValid = /^mongodb(\+srv)?:\/\//i.test(trimmed);
  if (!schemeValid) {
    return { schemeValid: false, hasUnencodedAtInCredentials: false };
  }

  const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3);
  const queryStart = afterScheme.indexOf('?');
  const hostAndPath = queryStart === -1 ? afterScheme : afterScheme.slice(0, queryStart);
  const queryString = queryStart === -1 ? '' : afterScheme.slice(queryStart + 1);

  const slashIdx = hostAndPath.indexOf('/');
  const authority = slashIdx === -1 ? hostAndPath : hostAndPath.slice(0, slashIdx);
  const dbPath = slashIdx === -1 ? '' : hostAndPath.slice(slashIdx + 1).trim();

  const atMatches = authority.match(/@/g) || [];
  const hasUnencodedAtInCredentials = atMatches.length > 1;

  const lastAtIdx = authority.lastIndexOf('@');
  const uriHost = (lastAtIdx === -1 ? authority : authority.slice(lastAtIdx + 1)).trim() || undefined;
  const uriDatabase = dbPath || '(cluster-default)';

  let authSource: string | undefined;
  if (queryString) {
    try {
      const params = new URLSearchParams(queryString);
      authSource = params.get('authSource') || undefined;
    } catch {
      authSource = undefined;
    }
  }

  return {
    schemeValid: true,
    hasUnencodedAtInCredentials,
    uriHost,
    uriDatabase,
    authSource: authSource || (/^mongodb\+srv:\/\//i.test(trimmed) ? 'admin (SRV default)' : 'default')
  };
}

export function classifyMongoError(message: string): DBErrorCategory {
  const msg = (message || '').toLowerCase();
  if (msg.includes('<db_password>') || msg.includes('<password>') || msg.includes('placeholder')) {
    return 'PLACEHOLDER_SECRET';
  }
  if (
    msg.includes('invalid scheme') ||
    msg.includes('expected connection string') ||
    msg.includes('cannot parse') ||
    msg.includes('unescaped') ||
    msg.includes('uri malformed')
  ) {
    return 'INVALID_URI_FORMAT';
  }
  if (
    msg.includes('authentication failed') ||
    msg.includes('bad auth') ||
    msg.includes('auth error') ||
    msg.includes('scram')
  ) {
    return 'AUTH_FAILED';
  }
  if (msg.includes('enotfound') || msg.includes('querysrv') || msg.includes('econnrefused')) {
    return 'DNS_OR_NETWORK';
  }
  if (msg.includes('timed out') || msg.includes('server selection') || msg.includes('whitelist')) {
    return 'IP_ALLOWLIST_OR_TIMEOUT';
  }
  return 'UNKNOWN';
}

function buildDiagnosticHint(params: {
  errorCategory: DBErrorCategory;
  envSource: MongoEnvVarName | 'NONE';
  duplicateEnvVarsDetected: boolean;
  uriDiag?: MongoUriDiagnostics;
  hadWrappingQuotes?: boolean;
}): string {
  const { errorCategory, envSource, duplicateEnvVarsDetected, uriDiag, hadWrappingQuotes } = params;
  const notes: string[] = [];

  if (duplicateEnvVarsDetected) {
    notes.push(
      `Both MONGODB_URI and MONGODB_URL are set; using ${envSource}. Remove the unused variable to prevent credential drift.`
    );
  }
  if (hadWrappingQuotes) {
    notes.push(`Outer quote characters were trimmed from ${envSource}.`);
  }
  if (uriDiag?.hasUnencodedAtInCredentials) {
    notes.push(
      `Detected an unencoded "@" inside credentials of ${envSource}; special characters in MongoDB passwords (such as @, :, /, ?, #, %) must be percent-encoded.`
    );
  }

  switch (errorCategory) {
    case 'MISSING_CONFIG':
      notes.push('Set MONGODB_URI in deployment environment variables to enable persistent Atlas storage.');
      break;
    case 'PLACEHOLDER_SECRET':
      notes.push(`Replace template placeholder text in ${envSource} with the real database password.`);
      break;
    case 'INVALID_URI_FORMAT':
      notes.push(
        `Verify ${envSource} starts with mongodb+srv:// or mongodb:// and percent-encode any special password characters.`
      );
      break;
    case 'AUTH_FAILED':
      notes.push(
        `Atlas rejected authentication for ${envSource}${
          uriDiag?.uriHost ? ` (${uriDiag.uriHost})` : ''
        }. Confirm the username/password match Atlas Database Access, special characters are URL-encoded, and authSource is admin (not overridden to an application database).`
      );
      break;
    case 'DNS_OR_NETWORK':
      notes.push(`Verify the Atlas cluster hostname in ${envSource} and outbound DNS resolution.`);
      break;
    case 'IP_ALLOWLIST_OR_TIMEOUT':
      notes.push('Verify outbound Render/server IP ranges are allowlisted under MongoDB Atlas Network Access.');
      break;
    default:
      notes.push(`Inspect ${envSource} configuration and Atlas cluster status.`);
      break;
  }

  return notes.join(' ');
}

export function getSupportsTransactions(): boolean {
  return Boolean(dbStatus.supportsTransactions) && mongoose.connection.readyState === 1;
}

export function getDBStatus(): DBStatus {
  return { ...dbStatus, configuredEnvVars: [...dbStatus.configuredEnvVars] };
}

export async function pingDB(): Promise<{ ok: boolean; latencyMs: number; readyState: number }> {
  const start = Date.now();
  const readyState = mongoose.connection.readyState;
  if (readyState !== 1 || !mongoose.connection.db) {
    return { ok: false, latencyMs: Date.now() - start, readyState };
  }
  try {
    await mongoose.connection.db.admin().ping();
    return { ok: true, latencyMs: Date.now() - start, readyState };
  } catch {
    return { ok: false, latencyMs: Date.now() - start, readyState: mongoose.connection.readyState };
  }
}

export async function connectDB(): Promise<string> {
  ensureConnectionListeners();
  const isProduction = process.env.NODE_ENV === 'production';
  const resolved = resolveMongoEnvConfig(process.env);
  const { uri, envSource, configuredEnvVars, duplicateEnvVarsDetected, hadWrappingQuotes } = resolved;

  console.log('MONGODB_URI / MONGODB_URL configured:', Boolean(uri));
  console.log('Selected MongoDB variable:', envSource);
  console.log('Configured MongoDB variable names:', configuredEnvVars.join(', ') || 'NONE');
  if (duplicateEnvVarsDetected) {
    console.log(
      `[MongoDB Warning] Both MONGODB_URI and MONGODB_URL are set; prioritizing ${envSource}.`
    );
  }

  const hasPlaceholderPassword =
    !!uri &&
    (uri.includes('<db_password>') ||
      uri.includes('<password>') ||
      uri.includes('MY_MONGODB_URI') ||
      uri.includes('MY_MONGODB_URL') ||
      uri.includes('user:password@cluster0'));

  const uriDiag = uri ? inspectMongoUri(uri) : undefined;
  const isExternalConfigured = !!uri && uri.length > 0 && !hasPlaceholderPassword;

  if (mongoose.connection.readyState === 1) {
    await mongoose.disconnect();
  }

  let atlasFailureError: string | undefined;
  let atlasErrorCategory: DBErrorCategory | undefined;
  let diagnosticHint: string | undefined;

  if (!uri) {
    atlasErrorCategory = 'MISSING_CONFIG';
    atlasFailureError = 'Neither MONGODB_URI nor MONGODB_URL is configured.';
    diagnosticHint = buildDiagnosticHint({
      errorCategory: atlasErrorCategory,
      envSource,
      duplicateEnvVarsDetected
    });
  } else if (hasPlaceholderPassword) {
    console.log(
      `[MongoDB Notice] Template placeholder detected in ${envSource}. Skipping external connection.`
    );
    atlasErrorCategory = 'PLACEHOLDER_SECRET';
    atlasFailureError = `Template placeholder detected in ${envSource}`;
    diagnosticHint = buildDiagnosticHint({
      errorCategory: atlasErrorCategory,
      envSource,
      duplicateEnvVarsDetected,
      uriDiag,
      hadWrappingQuotes
    });
  } else if (!uriDiag?.schemeValid) {
    atlasErrorCategory = 'INVALID_URI_FORMAT';
    atlasFailureError = `${envSource} does not start with mongodb:// or mongodb+srv://`;
    diagnosticHint = buildDiagnosticHint({
      errorCategory: atlasErrorCategory,
      envSource,
      duplicateEnvVarsDetected,
      uriDiag,
      hadWrappingQuotes
    });
  } else if (isExternalConfigured) {
    const maskedUri = maskMongoUri(uri);
    console.log(
      `Attempting external MongoDB connection via ${envSource} (host=${uriDiag.uriHost || 'unknown'}, db=${uriDiag.uriDatabase}, authSource=${uriDiag.authSource})...`
    );

    try {
      // Pass the trimmed connection string unchanged to the driver to preserve credentials & options
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: isProduction ? 5000 : 3000,
        connectTimeoutMS: isProduction ? 5000 : 3000
      });

      const supportsTransactions = await detectReplicaSetTransactions();
      dbStatus = {
        mode: 'atlas',
        connected: true,
        persistent: true,
        dataClassification: 'CONFIGURED_EXTERNAL_DB',
        envSource,
        configuredEnvVars,
        duplicateEnvVarsDetected,
        uriHost: uriDiag.uriHost,
        uriDatabase: uriDiag.uriDatabase,
        authSource: uriDiag.authSource,
        uriMasked: maskedUri,
        supportsTransactions,
        ...(duplicateEnvVarsDetected
          ? {
              diagnosticHint: `Connected via ${envSource}, but ${configuredEnvVars.join(
                ' and '
              )} are both set. Remove the unused variable to prevent confusion.`
            }
          : {})
      };

      console.log(
        `Connected to external MongoDB successfully via ${envSource} (host=${uriDiag.uriHost || 'unknown'}).`
      );

      if (mongoMemoryServer) {
        await mongoMemoryServer.stop();
        mongoMemoryServer = null;
      }

      return uri;
    } catch (err: any) {
      const sanitizedMsg = maskMongoUri(err?.message || 'Unknown MongoDB connection error');
      atlasErrorCategory = classifyMongoError(sanitizedMsg);
      atlasFailureError = sanitizedMsg;
      diagnosticHint = buildDiagnosticHint({
        errorCategory: atlasErrorCategory,
        envSource,
        duplicateEnvVarsDetected,
        uriDiag,
        hadWrappingQuotes
      });

      if (isProduction) {
        console.log(
          `[MongoDB Error] External MongoDB connection via ${envSource} failed (${atlasErrorCategory}: ${sanitizedMsg}).`
        );
      } else {
        console.log(
          `[MongoDB Notice] External MongoDB via ${envSource} unreachable from this dev environment (${atlasErrorCategory}); using embedded MongoMemoryServer sandbox fallback.`
        );
      }

      try {
        await mongoose.disconnect();
      } catch {
        // ignore cleanup error
      }
    }
  }

  // Production must never silently fall back to non-persistent embedded storage
  if (isProduction) {
    dbStatus = {
      mode: 'atlas',
      connected: false,
      persistent: false,
      dataClassification: 'ATLAS_CONNECTION_FAILED',
      envSource,
      configuredEnvVars,
      duplicateEnvVarsDetected,
      uriHost: uriDiag?.uriHost,
      uriDatabase: uriDiag?.uriDatabase,
      authSource: uriDiag?.authSource,
      uriMasked: uri ? maskMongoUri(uri) : '',
      supportsTransactions: false,
      error: atlasFailureError || 'Atlas connection failed in production mode',
      errorCategory: atlasErrorCategory || 'UNKNOWN',
      diagnosticHint,
      whitelistNotice: diagnosticHint || atlasFailureError
    };

    console.log(
      `[MongoDB CRITICAL] Production Atlas connection failed (${dbStatus.errorCategory}) using ${envSource}. Embedded sandbox fallback is disabled in NODE_ENV=production.`
    );

    return '';
  }

  if (!mongoMemoryServer) {
    mongoMemoryServer = await MongoMemoryServer.create({
      instance: {
        dbName: 'veloop_rewards'
      }
    });
  }

  const memoryUri = mongoMemoryServer.getUri();
  await mongoose.connect(memoryUri);
  const supportsTransactions = await detectReplicaSetTransactions();

  dbStatus = {
    mode: 'embedded',
    connected: true,
    persistent: false,
    dataClassification: 'SIMULATED_SANDBOX_FALLBACK',
    envSource,
    configuredEnvVars,
    duplicateEnvVarsDetected,
    ...(uriDiag?.uriHost ? { uriHost: uriDiag.uriHost } : {}),
    ...(uriDiag?.uriDatabase ? { uriDatabase: uriDiag.uriDatabase } : {}),
    ...(uriDiag?.authSource ? { authSource: uriDiag.authSource } : {}),
    uriMasked: maskMongoUri(memoryUri),
    supportsTransactions,
    ...(atlasFailureError && envSource !== 'NONE' ? { error: atlasFailureError } : {}),
    ...(atlasErrorCategory && envSource !== 'NONE' ? { errorCategory: atlasErrorCategory } : {}),
    ...(diagnosticHint ? { diagnosticHint, whitelistNotice: diagnosticHint } : {})
  };

  console.log('Embedded MongoDB sandbox engine ready (non-persistent in-memory development fallback).');

  return memoryUri;
}

export async function closeDB(): Promise<void> {
  await mongoose.disconnect();
  if (mongoMemoryServer) {
    await mongoMemoryServer.stop();
    mongoMemoryServer = null;
  }
  dbStatus.connected = false;
  dbStatus.persistent = false;
  dbStatus.supportsTransactions = false;
}
