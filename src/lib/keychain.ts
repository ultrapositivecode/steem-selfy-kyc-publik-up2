export interface KeychainResponse {
  success: boolean;
  error?: string;
  message?: string;
  result?: string;
}

declare global {
  interface Window {
    steem_keychain?: any;
    hive_keychain?: any;
    whalevault?: any;
  }
}

function getProvider(): { name: string, adapter: KeychainAdapter } {
  const log = {
    whalevault: !!window.whalevault,
    steem_keychain: !!window.steem_keychain,
    hive_keychain: !!window.hive_keychain
  };
  console.log('[Keychain] Перевірка провайдерів:', log);

  if (window.whalevault) return { name: 'whalevault', adapter: whaleVaultAdapter(window.whalevault) };
  if (window.hive_keychain) return { name: 'hive', adapter: hiveKeychainAdapter(window.hive_keychain) };
  if (window.steem_keychain) return { name: 'steem', adapter: steemKeychainAdapter(window.steem_keychain) };
  
  throw new Error("Розширення Steem/Hive/Whalevault Keychain не знайдено.");
}

interface KeychainAdapter {
  requestSignBuffer(username: string, message: string, keyType: string, callback: (res: KeychainResponse) => void): void;
  requestEncodeMessage(username: string, receiver: string, message: string, keyType: string, callback: (res: KeychainResponse) => void): void;
  requestVerifyKey(username: string, message: string, keyType: string, callback: (res: KeychainResponse) => void): void;
  requestCustomJson(username: string, id: string, keyType: string, json: string, display: string, callback: (res: KeychainResponse) => void): void;
  requestPost(username: string, title: string, body: string, parentPermlink: string, parentAuthor: string, jsonMetadata: string, permlink: string, category: string, callback: (res: KeychainResponse) => void): void;
}

const steemKeychainAdapter = (keychain: any): KeychainAdapter => ({
  requestSignBuffer: (u, m, k, c) => keychain.requestSignBuffer(u, m, k, c),
  requestEncodeMessage: (u, r, m, k, c) => keychain.requestEncodeMessage(u, r, m, k, c),
  requestVerifyKey: (u, m, k, c) => keychain.requestVerifyKey(u, m, k, c),
  requestCustomJson: (u, i, k, j, d, c) => keychain.requestCustomJson(u, i, k, j, d, c),
  requestPost: (u, t, b, pp, pa, j, pl, cat, c) => keychain.requestPost(u, t, b, pp, pa, j, pl, cat, c)
});
const hiveKeychainAdapter = steemKeychainAdapter;

const whaleVaultAdapter = (keychain: any): KeychainAdapter => ({
  requestSignBuffer: (u, m, k, c) => {
    if (typeof keychain.requestSignBuffer === 'function') {
      keychain.requestSignBuffer(u, m, c);
    } else {
      throw new Error("Whalevault не підтримує requestSignBuffer");
    }
  },
  requestEncodeMessage: (u, r, m, k, c) => {
    if (typeof keychain.requestEncodeMessage === 'function') {
      keychain.requestEncodeMessage(u, r, m, c);
    } else {
      throw new Error("Whalevault не підтримує requestEncodeMessage");
    }
  },
  requestVerifyKey: (u, m, k, c) => { throw new Error("Whalevault не підтримує requestVerifyKey"); },
  requestCustomJson: (u, i, k, j, d, c) => {
    if (typeof keychain.requestCustomJson === 'function') {
      keychain.requestCustomJson(u, i, j, c);
    } else {
      throw new Error("Whalevault не підтримує requestCustomJson");
    }
  },
  requestPost: (u, t, b, pp, pa, j, pl, cat, c) => {
    if (typeof keychain.requestPost === 'function') {
      keychain.requestPost(u, t, b, pp, pa, j, pl, cat, c);
    } else {
      throw new Error("Whalevault не підтримує requestPost");
    }
  }
});

/**
 * Функція для підпису даних через Keychain (для steemitimages)
 */
export async function signWithKeychain(username: string, data: string | object): Promise<string> {
  console.log(`[Keychain] Запит на підпис буфера для @${username}`);
  return new Promise(async (resolve, reject) => {
    try {
      const provider = getProvider();
      
      const message = typeof data === 'string' ? data : JSON.stringify(data);
      const keyType = 'Posting';

      const callback = (response: KeychainResponse) => {
        console.log(`[Keychain] Отримано відповідь:`, response);
        if (response.success && response.result) {
          console.log(`[Keychain] Підпис отримано успішно`);
          resolve(response.result); 
        } else {
          console.error(`[Keychain] Помилка підпису:`, response);
          reject(new Error(response.message || "Signing failed"));
        }
      };

      console.log(`[Keychain] Виклик requestSignBuffer для ${provider.name}`);
      provider.adapter.requestSignBuffer(username, message, keyType, callback);
    } catch (e: any) {
      console.error("[Keychain] Помилка підпису:", e);
      reject(e);
    }
  });
}

/**
 * Асиметричне шифрування AES-ключа
 */
export async function encodeMessage(username: string, receiver: string, message: string): Promise<string> {
  console.log(`[Keychain] Запит на шифрування Memo для @${receiver}`);
  return new Promise(async (resolve, reject) => {
    try {
      const provider = getProvider();
      
      const payload = message.startsWith('#') ? message : "#" + message;
      
      const callback = (response: KeychainResponse) => {
        console.log(`[Keychain] Отримано відповідь від encoding:`, response);
        if (response.success && response.result) {
          console.log(`[Keychain] Повідомлення зашифровано успішно`);
          resolve(response.result);
        } else {
          console.error(`[Keychain] Помилка шифрування:`, response);
          reject(new Error(response.message || "Encryption failed"));
        }
      };

      if (typeof provider.adapter.requestEncodeMessage === 'function') {
        console.log(`[Keychain] Виклик requestEncodeMessage для ${provider.name}`);
        provider.adapter.requestEncodeMessage(username, receiver, payload, 'Memo', callback);
      } else {
        console.warn(`[Keychain] requestEncodeMessage відсутня у ${provider.name}. Неможливо зашифрувати.`);
        reject(new Error("Шифрування не підтримується цим провайдером."));
      }
    } catch (e: any) {
        console.error("[Keychain] Помилка шифрування:", e);
      reject(e);
    }
  });
}

/**
 * Розшифрування повідомлення (AES-ключа)
 */
export async function verifyKey(username: string, encryptedMessage: string): Promise<string> {
  console.log(`[Keychain] Запит на розшифрування Memo для @${username}`);
  return new Promise((resolve, reject) => {
    try {
      const provider = getProvider();
      
      const payload = encryptedMessage.startsWith('#') ? encryptedMessage : "#" + encryptedMessage;

      provider.adapter.requestVerifyKey(username, payload, 'Memo', (response: KeychainResponse) => {
        if (response.success && response.result) {
          console.log(`[Keychain] Дані розшифровано`);
          let decrypted = response.result;
          if (decrypted.startsWith('#')) decrypted = decrypted.slice(1);
          resolve(decrypted);
        } else {
          console.error(`[Keychain] Помилка розшифрування:`, response);
          reject(new Error(response.message || "Decryption failed"));
        }
      });
    } catch (e: any) {
      reject(e);
    }
  });
}

/**
 * Публікація рішення в блокчейн через Custom JSON
 */
export async function broadcastCustomJson(username: string, id: string, jsonData: object, displayMsg: string = 'KYC Data'): Promise<string> {
  const cleanUsername = username.startsWith('@') ? username.substring(1) : username;
  console.log(`[Keychain] Надсилання Custom JSON (@${cleanUsername}, id: ${id})`);
  
  // Додано: виведення в консоль дати пристрою (локального часу) і часу сервера Steem
  try {
    const deviceDate = new Date();
    const deviceTimeISO = deviceDate.toISOString();
    const deviceTimeLocal = deviceDate.toString();
    const tzOffset = deviceDate.getTimezoneOffset();
    
    console.log(`[Debug] Час пристрою (браузера, ISO): ${deviceTimeISO}`);
    console.log(`[Debug] Час пристрою (локальний): ${deviceTimeLocal}`);
    console.log(`[Debug] Зміщення часового поясу: ${tzOffset} хв`);
    console.log(`[Debug] Timestamp: ${deviceDate.getTime()}`);
    
    // Спробуємо отримати поточний час блокчейна (серверний час)
    const response = await fetch("https://api.steemit.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "condenser_api.get_dynamic_global_properties",
        params: [],
        id: 1
      })
    });
    if (response.ok) {
      const data = await response.json();
      if (data.result && data.result.time) {
        console.log(`[Debug] Час сервера (Steem node): ${data.result.time}Z (block: ${data.result.head_block_number})`);
      }
    }
  } catch (err) {
    console.warn(`[Debug] Не вдалося отримати час сервера:`, err);
  }

  return new Promise((resolve, reject) => {
    try {
      const provider = getProvider();
      provider.adapter.requestCustomJson(
        cleanUsername,
        id,
        'Posting', 
        JSON.stringify(jsonData),
        displayMsg,
        (response: KeychainResponse) => {
          if (response.success) {
            console.log(`[Keychain] Custom JSON опубліковано`);
            resolve(response.result as string || "success");
          } else {
            console.error(`[Keychain] Помилка Custom JSON:`, response);
            reject(new Error(response.message || "Broadcast failed"));
          }
        }
      );
    } catch (e: any) {
      reject(e);
    }
  });
}

/**
 * Публікація KYC даних як коментаря (Data Comment). 
 * Це дозволяє блокчейну індексувати запис за тегом kyc-verification.
 */
export async function broadcastKYCComment(username: string, verifier: string, jsonData: object): Promise<string> {
  console.log(`[Keychain] Публікація KYC запису для @${verifier}`);
  return new Promise((resolve, reject) => {
    try {
      const provider = getProvider();
      const permlink = `kyc-${Date.now()}`;
      const title = ""; // Для коментаря заголовок зазвичай порожній
      const body = `🔒 KYC Verification Request from @${username} to @${verifier}.\n\nThis data is encrypted and only readable by the designated verifier.`;
      
      const jsonMetadata = JSON.stringify({
        tags: ["kyc-verification"],
        app: "steem-private-kyc/v1.1",
        kyc_data: jsonData // Всі дані (url, encrypted_key, hash) тут
      });

      // parent_author порожній, parent_permlink = тег (так створюється "пост" у тезі)
      provider.adapter.requestPost(
        username,
        title,
        body,
        "kyc-verification", 
        "", 
        jsonMetadata,
        permlink,
        "", 
        (response: KeychainResponse) => {
          if (response.success) {
            console.log(`[Keychain] Запис опубліковано: ${permlink}`);
            resolve(permlink);
          } else {
            console.error(`[Keychain] Помилка публікації:`, response);
            reject(new Error(response.message || "Broadcast failed"));
          }
        }
      );
    } catch (e: any) {
      reject(e);
    }
  });
}
