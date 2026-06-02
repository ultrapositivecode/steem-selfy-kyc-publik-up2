import React, { useState, useEffect } from 'react';
import { Upload, ShieldCheck, Loader2, RefreshCw, AlertTriangle } from 'lucide-react';
import { cn } from '../lib/utils';
import { encryptImage, normalizeImage } from '../lib/crypto';
import { encodeMessage, broadcastCustomJson } from '../lib/keychain';
import { uploadToSteemitImagesOrMock, fetchTrustedVerifiers } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface ApplicantViewProps {
  currentUser: string;
}

export function ApplicantView({ currentUser }: ApplicantViewProps) {
  const { t } = useI18n();
  const [verifierName, setVerifierName] = useState('');
  const [trustedVerifiers, setTrustedVerifiers] = useState<string[]>([]);
  const [isStrictMode, setIsStrictMode] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState({ text: '', type: 'info' });
  const [draftPayload, setDraftPayload] = useState<any>(null);

  useEffect(() => {
    fetchTrustedVerifiers().then(data => {
      setTrustedVerifiers(data.verifiers);
      setIsStrictMode(data.strictMode);
      if (data.strictMode && data.verifiers.length > 0) {
        setVerifierName(data.verifiers[0]);
      }
    });
    
    // Load cached draft
    try {
      const cached = localStorage.getItem(`kyc_draft_${currentUser}`);
      if (cached) {
        setDraftPayload(JSON.parse(cached));
      }
    } catch(e) {}
  }, [currentUser]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setPhoto(file);
      setPhotoPreview(URL.createObjectURL(file));
      setStatusMsg({ text: '', type: 'info' });
    }
  };

  const handleRetryTransaction = async () => {
    if (!draftPayload || !currentUser) return;
    setIsProcessing(true);
    try {
      setStatusMsg({ text: t('app_step5'), type: 'info' });
      const updatedPayload = { ...draftPayload, timestamp: Date.now() }; // Update time to bypass divergence
      await broadcastCustomJson(currentUser, 'kyc_verification_v1', updatedPayload);
      
      setStatusMsg({ text: t('app_success'), type: 'success' });
      localStorage.removeItem(`kyc_draft_${currentUser}`);
      setDraftPayload(null);
      setPhoto(null);
      setPhotoPreview(null);
    } catch (error: any) {
      console.error(error);
      setStatusMsg({ text: error.message || t('app_errGeneric'), type: 'error' });
      // Keep draft
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifierName) return setStatusMsg({ text: t('app_errVerifier'), type: 'error' });
    if (!photo) return setStatusMsg({ text: t('app_errPhoto'), type: 'error' });
    if (!currentUser) return setStatusMsg({ text: t('app_errUser'), type: 'error' });

    setIsProcessing(true);
    let kycPayload: any = null;
    
    try {
      // 0. Перевірка розміру (5MB)
      if (photo.size > 5 * 1024 * 1024) throw new Error(t('app_errSize'));

      // 1. Нормалізація зображення
      setStatusMsg({ text: t('app_step1'), type: 'info' });
      const normalizedBlob = await normalizeImage(photo);

      // 2. Шифрування зображення (AES)
      setStatusMsg({ text: t('app_step2'), type: 'info' });
      const { encryptedBlob, aesKeyRaw, ivRaw, originalHash } = await encryptImage(normalizedBlob);

      // 3. Шифрування AES-ключа (Keychain Memo)
      setStatusMsg({ text: t('app_step3'), type: 'info' });
      const aesKeyPayload = JSON.stringify({ key: aesKeyRaw, iv: ivRaw });
      const encryptedAesKeyStr = await encodeMessage(currentUser, verifierName, aesKeyPayload);

      // 4. Вивантаження зашифрованого файлу
      setStatusMsg({ text: t('app_step4'), type: 'info' });
      const uploadedImageUrl = await uploadToSteemitImagesOrMock(encryptedBlob, currentUser);

      // Configure payload & Cache locally to allow retry
      kycPayload = {
        type: 'kyc_request',
        verifier: verifierName,
        applicant: currentUser,
        encrypted_aes_key: encryptedAesKeyStr,
        image_url: uploadedImageUrl,
        original_hash: originalHash,
        timestamp: Date.now(),
        status: 'pending' as const
      };
      
      localStorage.setItem(`kyc_draft_${currentUser}`, JSON.stringify(kycPayload));
      setDraftPayload(kycPayload);

      // 5. Публікація в блокчейн
      setStatusMsg({ text: t('app_step5'), type: 'info' });
      await broadcastCustomJson(currentUser, 'kyc_verification_v1', kycPayload);

      // On Success, cleanup cache
      setStatusMsg({ text: t('app_success'), type: 'success' });
      localStorage.removeItem(`kyc_draft_${currentUser}`);
      setDraftPayload(null);
      setPhoto(null);
      setPhotoPreview(null);
      setVerifierName('');
    } catch (error: any) {
      console.error(error);
      const isTimeError = typeof error.message === 'string' && (error.message.includes('expired') || error.message.includes('now <') || error.message.includes('time'));
      if (isTimeError && kycPayload) {
        setStatusMsg({ text: t('app_timeSyncErrDesc'), type: 'error' });
      } else {
        setStatusMsg({ text: error.message || t('app_errGeneric'), type: 'error' });
      }
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-gray-900">{t('app_title')}</h2>
        <p className="mt-1 text-sm text-gray-500">
          {t('app_desc')}
        </p>
      </div>

      {draftPayload && (
        <div className="bg-yellow-50 border border-yellow-200 p-4 rounded-xl flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
          <div className="flex space-x-3 items-center">
            <AlertTriangle className="text-yellow-600 w-5 h-5 flex-shrink-0" />
            <div className="text-sm text-yellow-800">
              <p className="font-semibold">{t('app_timeSyncErrTitle')}</p>
              <p className="mt-1 text-xs opacity-90">{t('app_timeSyncErrDesc')}</p>
            </div>
          </div>
          <button 
            onClick={handleRetryTransaction}
            disabled={isProcessing}
            className="flex-shrink-0 w-full sm:w-auto inline-flex items-center justify-center px-4 py-2 bg-yellow-100 hover:bg-yellow-200 text-yellow-800 text-sm font-medium rounded-lg transition-colors border border-yellow-300 disabled:opacity-50"
          >
            <RefreshCw className={cn("w-4 h-4 mr-2", isProcessing && "animate-spin")} />
            {t('app_retryTxBtn')}
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="space-y-4">
          {trustedVerifiers.length > 0 && (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700">{t('app_officialAccountsLabel')}</label>
              <div className="flex flex-wrap gap-2">
                {trustedVerifiers.map(v => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVerifierName(v)}
                    className={cn(
                      "px-4 py-2 rounded-lg border text-sm font-medium transition-colors cursor-pointer flex items-center justify-center",
                      verifierName === v 
                        ? "bg-blue-50 border-blue-600 text-blue-700 ring-1 ring-blue-600" 
                        : "bg-white border-gray-300 text-gray-700 hover:bg-gray-50"
                    )}
                  >
                    @{v}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isStrictMode && (
            <div className="space-y-3">
              <label htmlFor="verifierName" className="block text-sm font-medium text-gray-700">
                {trustedVerifiers.length > 0 ? t('app_alternativeVerifierLabel') : t('app_verifierLabel')}
              </label>
              <div className="relative">
                <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
                <input
                  id="verifierName"
                  type="text"
                  list="trusted-verifiers"
                  value={verifierName}
                  onChange={(e) => setVerifierName(e.target.value.trim().toLowerCase())}
                  placeholder={t('app_verifierPlaceholder')}
                  className="pl-10 w-full placeholder:text-gray-400 text-gray-900 border-gray-300 rounded-lg shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm py-2.5 px-3 border"
                />
                <datalist id="trusted-verifiers">
                  {trustedVerifiers.map(v => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <label className="block text-sm font-medium text-gray-700">{t('app_photoLabel')}</label>
          <div className="flex justify-center px-6 pt-5 pb-6 border-2 border-gray-300 border-dashed rounded-xl overflow-hidden relative group hover:border-blue-500 transition-colors">
            {photoPreview ? (
              <div className="space-y-4 w-full flex flex-col items-center">
                <img src={photoPreview} alt="Selfie Preview" className="max-h-48 object-contain rounded-md select-none pointer-events-none" onContextMenu={(e) => e.preventDefault()} />
                <button
                  type="button"
                  onClick={() => { setPhoto(null); setPhotoPreview(null); }}
                  className="text-sm font-medium text-red-600 hover:text-red-500"
                >
                  {t('app_removePhoto')}
                </button>
              </div>
            ) : (
              <div className="space-y-2 text-center">
                <Upload className="mx-auto h-12 w-12 text-gray-400 group-hover:text-blue-500 transition-colors" />
                <div className="flex text-sm text-gray-600 justify-center">
                  <label htmlFor="file-upload" className="relative cursor-pointer bg-white rounded-md font-medium text-blue-600 hover:text-blue-500 focus-within:outline-none focus-within:ring-2 focus-within:ring-offset-2 focus-within:ring-blue-500">
                    <span>{t('app_uploadSelfie')}</span>
                    <input id="file-upload" name="file-upload" type="file" className="sr-only" accept="image/png, image/jpeg, image/webp" onChange={handleFileChange} />
                  </label>
                </div>
                <p className="text-xs text-gray-500">{t('app_photoDesc')}</p>
              </div>
            )}
          </div>
        </div>

        {statusMsg.text && (
          <div className={cn("p-4 rounded-lg text-sm border", {
            'bg-blue-50 text-blue-800 border-blue-200': statusMsg.type === 'info',
            'bg-green-50 text-green-800 border-green-200': statusMsg.type === 'success',
            'bg-red-50 text-red-800 border-red-200': statusMsg.type === 'error',
          })}>
            {statusMsg.text}
          </div>
        )}

        <button
          type="submit"
          disabled={isProcessing || !currentUser || !!draftPayload}
          className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {isProcessing ? (
            <>
              <Loader2 className="animate-spin -ml-1 mr-2 h-5 w-5" />
              {t('app_processing')}
            </>
          ) : draftPayload ? (
            'Draft Cached (Use Retry)'
          ) : (
            t('app_submitBtn')
          )}
        </button>
      </form>
    </div>
  );
}
