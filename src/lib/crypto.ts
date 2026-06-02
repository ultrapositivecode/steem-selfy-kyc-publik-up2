export interface EncryptedPayload {
  encryptedBlob: Blob;
  aesKeyRaw: number[];
  ivRaw: number[];
  originalHash: string;
}

export async function calculateHash(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

// Перетворення бінарних даних в пікселі дійсного PNG зображення
async function bufferToValidPngBlob(buffer: ArrayBuffer): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      const dataView = new Uint8Array(buffer);
      const totalPixels = Math.ceil(dataView.length / 3);
      const width = Math.ceil(Math.sqrt(totalPixels));
      const height = width; // Квадратне фото

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Canvas context failed"));

      // Додаємо метадані про реальну довжину байтів у перший піксель R,G,B + 1 байт
      // Для простоти ми будемо кодувати довжину в перші 4 байти масиву (Uint32)
      const bufferWithLength = new Uint8Array(4 + dataView.length);
      new DataView(bufferWithLength.buffer).setUint32(0, dataView.length, false);
      bufferWithLength.set(dataView, 4);

      const realTotalPixels = Math.ceil(bufferWithLength.length / 3);
      const imageData = ctx.createImageData(width, height);

      let byteIndex = 0;
      for (let i = 0; i < realTotalPixels; i++) {
        const pixelIndex = i * 4;
        imageData.data[pixelIndex] = byteIndex < bufferWithLength.length ? bufferWithLength[byteIndex++] : 0;     // R
        imageData.data[pixelIndex + 1] = byteIndex < bufferWithLength.length ? bufferWithLength[byteIndex++] : 0; // G
        imageData.data[pixelIndex + 2] = byteIndex < bufferWithLength.length ? bufferWithLength[byteIndex++] : 0; // B
        imageData.data[pixelIndex + 3] = 255;                                                                     // A (ніколи не буває прозорим)
      }

      ctx.putImageData(imageData, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("PNG blob creation failed"));
      }, "image/png");
    } catch (e) {
      reject(e);
    }
  });
}

// Відновлення бінарних даних з PNG пікселів
async function pngBlobToBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "Anonymous"; // Важливо для скачування з steemitimages
    img.src = URL.createObjectURL(blob);
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const width = img.width;
        const height = img.height;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas context failed"));
        
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(img.src);
        
        const imageData = ctx.getImageData(0, 0, width, height);
        const maxBytes = (width * height) * 3;
        const extractedBuffer = new Uint8Array(maxBytes);
        
        let writeIndex = 0;
        for (let i = 0; i < width * height; i++) {
          const pixelIndex = i * 4;
          extractedBuffer[writeIndex++] = imageData.data[pixelIndex];
          extractedBuffer[writeIndex++] = imageData.data[pixelIndex + 1];
          extractedBuffer[writeIndex++] = imageData.data[pixelIndex + 2];
        }

        // Перші 4 байти - це довжина оригінальних збережених даних
        const length = new DataView(extractedBuffer.buffer).getUint32(0, false);
        
        if (length > extractedBuffer.length - 4 || length === 0) {
           return reject(new Error("Некоректні дані у зашифрованому зображенні (pos.1)"));
        }
        
        const originalData = extractedBuffer.slice(4, 4 + length);
        resolve(originalData.buffer);
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error("Помилка завантаження PNG контейнера"));
  });
}

export async function normalizeImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      let width = img.width;
      let height = img.height;

      // Обмежуємо максимальний розмір для стабільності (наприклад, 2500px по більшій стороні)
      const MAX_SIDE = 2500;
      if (width > MAX_SIDE || height > MAX_SIDE) {
        if (width > height) {
          height = (height / width) * MAX_SIDE;
          width = MAX_SIDE;
        } else {
          width = (width / height) * MAX_SIDE;
          height = MAX_SIDE;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Canvas context failed"));
      
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(img.src);
      
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Conversion to PNG failed"));
      }, "image/png");
    };
    img.onerror = () => reject(new Error("Failed to load image file"));
  });
}

export async function encryptImage(file: Blob): Promise<EncryptedPayload> {
  // 1. Генеруємо випадковий AES ключ (256 біт) та вектор ініціалізації (IV)
  const aesKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const ivRaw = crypto.getRandomValues(new Uint8Array(12));

  // 2. Імпортуємо ключ у форматі, зрозумілому для Web Crypto API
  const cryptoKey = await crypto.subtle.importKey(
    "raw", 
    aesKeyRaw, 
    "AES-GCM", 
    false, 
    ["encrypt"]
  );

  // 3. Зчитуємо зображення як ArrayBuffer
  const fileBuffer = await file.arrayBuffer();

  // 4. Обчислюємо хеш оригіналу для майбутньої перевірки цілісності
  const originalHash = await calculateHash(fileBuffer);

  // 5. Шифруємо файл
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: ivRaw },
    cryptoKey,
    fileBuffer
  );

  const stegoBlob = await bufferToValidPngBlob(encryptedBuffer);

  return {
    encryptedBlob: stegoBlob,
    aesKeyRaw: Array.from(aesKeyRaw),
    ivRaw: Array.from(ivRaw),
    originalHash
  };
}

export async function decryptImage(encryptedBlob: Blob, aesKeyRaw: number[], ivRaw: number[]): Promise<{ url: string; buffer: ArrayBuffer }> {
  // 1. Відтворюємо масиви байтів
  const aesKeyArray = new Uint8Array(aesKeyRaw);
  const ivArray = new Uint8Array(ivRaw);

  // 2. Зчитуємо зашифрований Blob як ArrayBuffer (або розпаковуємо з PNG пікселів)
  let encryptedBuffer: ArrayBuffer;
  if (encryptedBlob.type === "application/octet-stream" || encryptedBlob.type === "") {
    encryptedBuffer = await encryptedBlob.arrayBuffer();
  } else {
    encryptedBuffer = await pngBlobToBuffer(encryptedBlob);
  }

  // 3. Імпортуємо ключ для розшифрування
  const cryptoKey = await crypto.subtle.importKey(
    "raw", 
    aesKeyArray, 
    "AES-GCM", 
    false, 
    ["decrypt"]
  );

  // 4. Розшифровуємо байти
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivArray },
    cryptoKey,
    encryptedBuffer
  );

  // 5. Конвертуємо розшифровані байти у зручний URL (Blob)
  const decryptedBlob = new Blob([decryptedBuffer], { type: "image/png" }); 
  return {
    url: URL.createObjectURL(decryptedBlob),
    buffer: decryptedBuffer
  };
}
