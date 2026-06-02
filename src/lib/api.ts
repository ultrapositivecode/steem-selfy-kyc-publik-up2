import { signWithKeychain } from "./keychain";

// Структура KYC запиту в блокчейні
export interface KYCRequestData {
  type: string;
  verifier: string;
  applicant: string;
  encrypted_aes_key: string;
  image_url: string;
  original_hash: string;
  timestamp: number;
  status: 'pending' | 'approved' | 'rejected';
}

const STEEM_NODES = [
  "https://api.steemit.com",
  "https://api.justyy.com"
];

/**
 * Безпечне отримання історії акаунта (уникає помилки limit <= seq в Steem)
 */
async function fetchAccountHistorySafe(account: string, node: string, maxLimit: number = 5000): Promise<any[]> {
  const seqRes = await fetch(node, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "condenser_api.get_account_history",
      params: [account, -1, 0],
      id: "seq"
    })
  });
  if (!seqRes.ok) throw new Error(`Node ${node} response not OK`);
  const seqData = await seqRes.json();
  if (seqData.error) throw new Error(`RPC Error: ${seqData.error.message}`);
  if (!seqData.result || !seqData.result.length) return [];
  
  const maxSeq = seqData.result[0][0]; 
  
  let allItems: any[] = [];
  let currentStart = maxSeq;
  let remaining = maxLimit;
  let currentFetchLimit = 1000;
  
  while (remaining > 0 && currentStart >= 0) {
    const limit = Math.min(currentFetchLimit, currentStart, remaining - 1);
    if (limit < 0) break;

    const res = await fetch(node, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "condenser_api.get_account_history",
        params: [account, currentStart, limit],
        id: "history"
      })
    });
    
    if (!res.ok) throw new Error(`Node ${node} response not OK for history`);
    const data = await res.json();
    
    if (data.error) {
      if (data.error.message && data.error.message.includes("upper limit is 100")) {
        currentFetchLimit = 100; // Downgrade limit and retry this loop iteration
        continue;
      }
      throw new Error(`RPC Error: ${data.error.message}`);
    }
    
    const items = data.result || [];
    if (!items.length) break;

    allItems = items.concat(allItems);
    
    currentStart = items[0][0] - 1;
    remaining -= items.length;
  }
  
  return allItems;
}

/**
 * Отримання списку заявок від КОНКРЕТНОГО заявника
 * (Пошук "чистих" Custom JSON в його історії)
 */
export async function fetchRequestsByApplicant(applicant: string, verifierAccount: string): Promise<KYCRequestData[]> {
  const cleanVerifier = verifierAccount.replace('@', '').toLowerCase();
  const cleanApplicant = applicant.replace('@', '').toLowerCase();
  
  for (const node of STEEM_NODES) {
    try {
      console.log(`[API] Обробка запиту о ${new Date().toISOString()} (Локальний час)`);
      console.log(`[API] Пошук прямих заявок від @${cleanApplicant} для верифікатора @${cleanVerifier} на ${node}`);
      const historyItems = await fetchAccountHistorySafe(cleanApplicant, node, 5000);
      console.log(`[API] Отримано ${historyItems.length} записів історії`);

      const kycRequests: KYCRequestData[] = [];
      const decisions = await fetchVerifierDecisions(cleanVerifier, node);

      for (const tx of historyItems) {
        const op = tx[1].op;
        if (op[0] === 'custom_json' && op[1].id === 'kyc_verification_v1') {
          try {
            const data = typeof op[1].json === 'string' ? JSON.parse(op[1].json) : op[1].json;
            const dataVerifier = (data.verifier || '').replace('@', '').toLowerCase();
            
            if (dataVerifier === cleanVerifier) {
              kycRequests.push({
                ...data,
                applicant: cleanApplicant,
                status: decisions[data.timestamp] || 'pending'
              });
            }
          } catch (e) { continue; }
        }
      }
      
      console.log(`[API] Знайдено ${kycRequests.length} kyc_verification_v1 JSONs.`);
      
      // Якщо нода відповіла успішно, повертаємо результат (навіть якщо він порожній)
      return kycRequests.sort((a, b) => b.timestamp - a.timestamp);
    } catch (error) {
      console.warn(`[API] Помилка вузла ${node}:`, error);
    }
  }
  return [];
}

/**
 * Допоміжна функція для отримання рішень верифікатора
 */
async function fetchVerifierDecisions(verifier: string, node: string): Promise<Record<number, 'approved' | 'rejected'>> {
  const decisions: Record<number, 'approved' | 'rejected'> = {};
  const historyItems = await fetchAccountHistorySafe(verifier, node, 5000);
  for (const tx of historyItems) {
    const op = tx[1].op;
    if (op[0] === 'custom_json' && op[1].id === 'kyc_decision_v1') {
      try {
        const data = typeof op[1].json === 'string' ? JSON.parse(op[1].json) : op[1].json;
        decisions[data.ref_timestamp] = data.status;
      } catch (e) { continue; }
    }
  }
  return decisions;
}

/**
 * Отримання списку заявок через сканування тегу kyc-verification
 */
export async function fetchBlockchainRequests(verifierAccount: string): Promise<KYCRequestData[]> {
  // Since we migrated to custom_json transactions instead of posts, 
  // we can no longer find requests using tag search (get_discussions_by_created).
  // Verifiers MUST use direct search (fetchRequestsByApplicant) to find requests.
  // We return an empty array here so the UI doesn't crash, but it will rely on manual search.
  return [];
}

/**
 * Завантажувач зображень (Спроба завантажити на steemitimages)
 */
export async function uploadToSteemitImagesOrMock(blob: Blob, username: string): Promise<string> {
  try {
    const cleanUsername = username.startsWith('@') ? username.substring(1) : username;
    
    // Формуємо дані для підпису: "ImageSigningChallenge" + байтові дані зображення
    const challengeBytes = new TextEncoder().encode("ImageSigningChallenge");
    const imageBytes = new Uint8Array(await blob.arrayBuffer());
    
    const combinedBytes = new Uint8Array(challengeBytes.length + imageBytes.length);
    combinedBytes.set(challengeBytes);
    combinedBytes.set(imageBytes, challengeBytes.length);
    
    const bufferData = { type: 'Buffer', data: Array.from(combinedBytes) };
    
    // Використовуємо буфер даних для підпису через Keychain
    // Очікується, що signWithKeychain сприйме об'єкт і зробить JSON.stringify(bufferData)
    const signature = await signWithKeychain(cleanUsername, bufferData);
    
    // URL для steemitimages очікує формат: https://steemitimages.com/username/signature
    const uploadUrl = `https://steemitimages.com/${cleanUsername}/${signature}`;
    
    const formData = new FormData();
    formData.append('file', blob, 'kyc_data.png');

    const response = await fetch(uploadUrl, {
      method: 'POST',
      body: formData
    });

    const data = await response.json();
    if (data && data.url) return data.url;
    throw new Error('Upload failed or rejected by steemitimages: ' + JSON.stringify(data));
  } catch (error: any) {
    console.error("[API] Steemitimages failed:", error);
    throw new Error("Не вдалося завантажити зображення на Steemit Images. " + error.message);
  }
}

export async function fetchEncryptedImageBlob(url: string, retries = 3): Promise<Blob> {
  const waitMs = 2500; // 2.5 seconds between retries to allow CDN propagation
  let lastError: any = null;
  
  for (let i = 0; i < retries; i++) {
    try {
      if (i > 0) {
        console.log(`[API] Повторна спроба завантаження зображення (${i + 1}/${retries})...`);
      }
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.blob();
    } catch (e: any) {
      lastError = e;
      if (i < retries - 1) {
        await new Promise(resolve => setTimeout(resolve, waitMs));
      }
    }
  }
  
  throw new Error(`Failed to download encrypted image from ${url} after ${retries} attempts: ${lastError?.message}`);
}

/**
 * Перевіряє безпосередньо історію верифікатора на наявність рішення щодо апліканта.
 * Повертає останній статус, якщо знайдено.
 */
export async function getApplicantStatusFromVerifier(applicant: string, verifier: string): Promise<'approved' | 'rejected' | 'pending'> {
  const cleanApplicant = applicant.replace('@', '').toLowerCase();
  const cleanVerifier = verifier.replace('@', '').toLowerCase();

  for (const node of STEEM_NODES) {
    try {
      console.log(`[API] Перевірка рішень верифікатора @${cleanVerifier} щодо апліканта @${cleanApplicant} на ${node}`);
      const historyItems = await fetchAccountHistorySafe(cleanVerifier, node, 5000);
      console.log(`[API] Отримано ${historyItems.length} записів з історії верифікатора`);
      
      let latestStatus: 'approved' | 'rejected' | 'pending' = 'pending';

      for (const tx of historyItems) {
        const op = tx[1].op;
        if (op[0] === 'custom_json') {
          if (op[1].id === 'kyc_decision_v1') {
            try {
              const data = typeof op[1].json === 'string' ? JSON.parse(op[1].json) : op[1].json;
              console.log(`[API] Processing kyc_decision_v1:`, data);
              if (data.applicant && data.applicant.replace('@', '').toLowerCase() === cleanApplicant) {
                console.log(`[API] Знайдено рішення для ${cleanApplicant}: ${data.status}`);
                latestStatus = data.status;
              }
            } catch (e) { console.warn('JSON parse error', e); continue; }
          }
        }
      }
      
      // Повертаємо знайдений статус (доведено, що нода працює)
      return latestStatus;
    } catch (e) {
      console.warn(`[API] getApplicantStatusFromVerifier error on ${node}:`, e);
    }
  }
  return 'pending';
}

export interface VerifiersConfig {
  verifiers: string[];
  strictMode: boolean;
}

/**
 * Отримує список офіційних верифікаторів.
 */
export async function fetchTrustedVerifiers(): Promise<VerifiersConfig> {
  try {
    const res = await fetch('/verifiers.json');
    if (res.ok) {
      const data = await res.json();
      return {
        verifiers: data.official_verifiers || [],
        strictMode: data.strict_mode === true
      };
    }
  } catch (e) {
    console.error('Failed to load verifiers', e);
  }
  return { verifiers: [], strictMode: false };
}

/**
 * Отримує точний час з блокчейну (з будь-якої доступної ноди) і повертає різницю з локальним пристроєм у мілісекундах.
 */
export async function getBlockchainTimeOffset(): Promise<number> {
  for (const node of STEEM_NODES) {
    try {
      const res = await fetch(node, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "condenser_api.get_dynamic_global_properties",
          params: [],
          id: "time"
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.result && data.result.time) {
          const blockchainTime = new Date(data.result.time + 'Z').getTime();
          const localTime = Date.now();
          return localTime - blockchainTime; // Returns offset in milliseconds
        }
      }
    } catch (e) {
      console.warn(`[API] Time sync failed on ${node}:`, e);
    }
  }
  return 0; // Assume 0 if failed
}
