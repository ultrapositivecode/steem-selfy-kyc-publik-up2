import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Unlock, CheckCircle2, XCircle, Loader2, UserSearch, Search, Clock } from 'lucide-react';
import { format } from 'date-fns';
import { fetchEncryptedImageBlob, fetchBlockchainRequests, KYCRequestData, fetchRequestsByApplicant, getApplicantStatusFromVerifier } from '../lib/api';
import { verifyKey, broadcastCustomJson } from '../lib/keychain';
import { decryptImage, calculateHash } from '../lib/crypto';
import { cn } from '../lib/utils';
import { AlertTriangle } from 'lucide-react';
import { useI18n } from '../lib/i18n';

interface VerifierViewProps {
  currentUser: string;
}

export function VerifierView({ currentUser }: VerifierViewProps) {
  const { t } = useI18n();
  const [requests, setRequests] = useState<KYCRequestData[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeDecryptedImage, setActiveDecryptedImage] = useState<{ ts: number, url: string, isHashValid: boolean } | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchApplicant, setSearchApplicant] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [lastSearchedApplicant, setLastSearchedApplicant] = useState('');
  const [searchedApplicantStatus, setSearchedApplicantStatus] = useState<'approved' | 'rejected' | 'pending'>('pending');

  const loadRequests = useCallback(async () => {
    if (!currentUser) return;
    setIsRefreshing(true);
    setErrorMsg('');
    try {
      // Оскільки ми змінили пошук (тепер шукаємо напряму за ніком), за замовчуванням просто очищаємо
      // або залишаємо поточні відображені запити
      setRequests([]);
    } catch (e: any) {
      setErrorMsg(t('ver_errNoData'));
    } finally {
      setIsRefreshing(false);
    }
  }, [currentUser, t]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const handleManualSearch = async () => {
    if (!searchApplicant.trim()) return;
    setIsSearching(true);
    setErrorMsg('');
    const applicantSearch = searchApplicant.trim().toLowerCase();
    setLastSearchedApplicant(applicantSearch);
    setSearchedApplicantStatus('pending'); // default, will be updated next
    try {
      // Спочатку перевіряємо чи є вже рішення у самого верифікатора щодо цього користувача
      const statusFromVerifier = await getApplicantStatusFromVerifier(applicantSearch, currentUser);
      setSearchedApplicantStatus(statusFromVerifier);

      let data = await fetchRequestsByApplicant(applicantSearch, currentUser);
      
      // Якщо аплікант вже верифікований (схвалений), ми ховаємо його заявки з пошуку
      if (statusFromVerifier === 'approved') {
        data = []; 
      }

      if (data.length > 0) {
        setRequests(prev => {
          const existingTimestamps = new Set(prev.map(r => r.timestamp));
          const newRequests = data.filter(r => !existingTimestamps.has(r.timestamp));
          // Фільтруємо попередні запити цього апліканта, якщо ми знайшли нові
          // Але краще просто замінити всі його старі запити новими, щоб оновити статуси
          const filteredPrev = prev.filter(r => r.applicant.toLowerCase() !== applicantSearch);
          return [...newRequests, ...filteredPrev].sort((a, b) => b.timestamp - a.timestamp);
        });
      } else if (statusFromVerifier === 'pending') {
        setErrorMsg(t('ver_errNotFound'));
        setRequests(prev => prev.filter(r => r.applicant.toLowerCase() !== applicantSearch));
      } else {
        // Якщо rejected або approved і немає нових даних
        setRequests(prev => prev.filter(r => r.applicant.toLowerCase() !== applicantSearch));
      }
    } catch (e) {
      setErrorMsg(t('ver_errSearch'));
    } finally {
      setIsSearching(false);
    }
  };

  const handleDecrypt = async (req: KYCRequestData) => {
    setProcessingId(req.timestamp);
    setErrorMsg('');
    try {
      // 1. Спочатку завантажуємо зашифроване зображення (щоб не відкривати Keychain дарма, якщо файл недоступний/старий)
      const encryptedBlob = await fetchEncryptedImageBlob(req.image_url);

      // 2. Дешифруємо AES-ключ за допомогою Steem Keychain (Private Memo Key)
      const decryptedAesJsonStr = await verifyKey(currentUser, req.encrypted_aes_key);
      const parsedKeys = JSON.parse(decryptedAesJsonStr);
      
      if (!parsedKeys.key || !parsedKeys.iv) {
        throw new Error(t('ver_errKeys'));
      }

      // 3. Розшифровуємо зображення використовуючи відновлений AES-ключ
      const { url, buffer } = await decryptImage(encryptedBlob, parsedKeys.key, parsedKeys.iv);
      
      // 4. Перевіряємо хеш розшифрованого файлу
      const actualHash = await calculateHash(buffer);
      const isHashValid = actualHash === req.original_hash;
      
      setActiveDecryptedImage({ ts: req.timestamp, url, isHashValid });
    } catch (e: any) {
      console.error(e);
      setErrorMsg(`${t('ver_errDecryptLoad')} ${e.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleAction = async (req: KYCRequestData, status: 'approved' | 'rejected') => {
    setProcessingId(req.timestamp);
    try {
      // Публікація рішення в блокчейн
      await broadcastCustomJson(currentUser, 'kyc_decision_v1', {
        applicant: req.applicant,
        status: status,
        ref_timestamp: req.timestamp
      });

      // Оптимістичне оновлення UI без setTimeout/loadRequests
      if (status === 'approved') {
        // Ховаємо всі запити цього апліканта, він верифікований!
        setRequests(prev => prev.filter(r => r.applicant !== req.applicant));
      } else {
        // Оновлюємо статус запиту на rejected
        setRequests(prev => prev.map(r => r.timestamp === req.timestamp ? { ...r, status } : r));
      }

      if (lastSearchedApplicant === req.applicant.toLowerCase()) {
        setSearchedApplicantStatus(status);
      }

      if (activeDecryptedImage?.ts === req.timestamp) {
        handleCloseImage();
      }
    } catch (e: any) {
      console.error(e);
      setErrorMsg(`${t('ver_errSave')} ${e.message}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleCloseImage = () => {
    if (activeDecryptedImage) {
      URL.revokeObjectURL(activeDecryptedImage.url);
      setActiveDecryptedImage(null);
    }
  };

  const searchedRequest = lastSearchedApplicant ? requests.find(r => r.applicant.toLowerCase() === lastSearchedApplicant) : null;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-gray-900">{t('ver_title')}</h2>
          <p className="mt-1 text-sm text-gray-500">{t('ver_desc')}</p>
        </div>
        <button
          onClick={loadRequests}
          disabled={isRefreshing || !currentUser}
          className="inline-flex items-center px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg shadow-sm hover:bg-gray-50 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={cn("w-4 h-4 mr-2", isRefreshing && "animate-spin")} />
          {t('ver_refresh')}
        </button>
      </div>

      {/* Пошук за нікнеймом */}
      <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm space-y-3">
        <label className="text-sm font-medium text-gray-700 block">{t('ver_searchLabel')}</label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              placeholder={t('ver_searchPlaceholder')}
              value={searchApplicant}
              onChange={(e) => setSearchApplicant(e.target.value)}
              className="w-full pl-10 pr-4 py-2 text-sm rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            />
            <UserSearch className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          </div>
          <button
            onClick={handleManualSearch}
            disabled={isSearching || !searchApplicant}
            className="inline-flex items-center px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-sm"
          >
            {isSearching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
            {t('ver_searchBtn')}
          </button>
        </div>

        {lastSearchedApplicant && !isSearching && (
          <div className={cn("mt-4 p-4 rounded-lg border", 
            searchedApplicantStatus === 'approved' ? "bg-green-50 border-green-200" :
            searchedApplicantStatus === 'rejected' ? "bg-red-50 border-red-200" :
            searchedRequest ? "bg-yellow-50 border-yellow-200" : 
            "bg-gray-50 border-gray-200"
          )}>
            <div className="flex items-center space-x-3">
              {searchedApplicantStatus === 'approved' ? <CheckCircle2 className="w-6 h-6 text-green-600" /> :
               searchedApplicantStatus === 'rejected' ? <XCircle className="w-6 h-6 text-red-600" /> :
               searchedRequest ? <Clock className="w-6 h-6 text-yellow-600" /> :
               <UserSearch className="w-6 h-6 text-gray-400" />
              }
              <div>
                <h3 className="font-semibold text-gray-900">
                  {t('ver_statusBannerTitle', { user: lastSearchedApplicant })}
                </h3>
                <p className={cn("text-sm font-medium", 
                  searchedApplicantStatus === 'approved' ? "text-green-700" :
                  searchedApplicantStatus === 'rejected' ? "text-red-700" :
                  searchedRequest ? "text-yellow-700" :
                  "text-gray-500"
                )}>
                  {searchedApplicantStatus === 'approved' ? t('ver_statusApprovedBanner') :
                   searchedApplicantStatus === 'rejected' ? t('ver_statusRejectedBanner') :
                   searchedRequest ? t('ver_statusPendingBanner') :
                   t('ver_statusNoRequest')}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      <div className="bg-white shadow ring-1 ring-black ring-opacity-5 sm:rounded-lg overflow-hidden">
        <ul className="divide-y divide-gray-200">
          {requests.length === 0 ? (
            <li className="p-8 text-center text-gray-500 text-sm">{t('ver_noRequests')}</li>
          ) : (
            requests.map((req) => (
              <li key={req.timestamp} className="p-6 transition-colors hover:bg-gray-50/50">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <div className={cn("flex-shrink-0 w-2.5 h-2.5 rounded-full", {
                      "bg-yellow-400": req.status === 'pending',
                      "bg-green-500": req.status === 'approved',
                      "bg-red-500": req.status === 'rejected',
                    })} />
                    <p className="text-sm font-medium text-gray-900">@{req.applicant}</p>
                    <span className="text-xs text-gray-500">• {format(req.timestamp, 'dd MMM yyyy HH:mm')}</span>
                  </div>
                  
                  <div className="flex items-center space-x-2">
                    {req.status === 'pending' && activeDecryptedImage?.ts !== req.timestamp && (
                      <button
                        onClick={() => handleDecrypt(req)}
                        disabled={processingId === req.timestamp}
                        className="inline-flex items-center justify-center px-3 py-1.5 border border-transparent text-xs font-medium rounded text-blue-700 bg-blue-100 hover:bg-blue-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
                      >
                        {processingId === req.timestamp ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Unlock className="w-4 h-4 mr-1.5" />}
                        {t('ver_decryptBtn')}
                      </button>
                    )}
                    {req.status !== 'pending' && (
                      <span className="text-sm text-gray-500 capitalize">
                        {req.status === 'approved' ? t('ver_statusApproved') : req.status === 'rejected' ? t('ver_statusRejected') : req.status}
                      </span>
                    )}
                  </div>
                </div>

                {/* Розшифроване зображення і кнопки дій */}
                {activeDecryptedImage?.ts === req.timestamp && (
                   <div className="mt-6 p-4 bg-gray-50 rounded-xl border border-gray-200 animate-in fade-in slide-in-from-top-4 duration-300">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex flex-col">
                        <div className="text-sm text-gray-600 font-medium flex items-center">
                          <Unlock className="w-4 h-4 mr-2 text-green-600" /> 
                          {t('ver_decryptedMsg')}
                        </div>
                        <div className={cn("text-xs mt-1 flex items-center font-semibold", 
                          activeDecryptedImage.isHashValid ? "text-green-600" : "text-red-600")}>
                          {activeDecryptedImage.isHashValid ? (
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 mr-1" />
                          )}
                          {activeDecryptedImage.isHashValid ? t('ver_hashValid') : t('ver_hashInvalid')}
                        </div>
                      </div>
                      <button 
                        onClick={handleCloseImage}
                        className="text-xs text-gray-500 hover:text-gray-700 font-medium underline"
                      >
                        {t('ver_hidePhoto')}
                      </button>
                    </div>
                    
                    <div className="flex flex-col sm:flex-row gap-6">
                      <div className="flex-1 bg-white p-2 rounded-lg border border-gray-200 shadow-sm relative">
                        {/* overlay to block long press saving on mobile */}
                        <div className="absolute inset-0 z-10 opactiy-0"></div>
                        <img src={activeDecryptedImage.url} alt="Decrypted KYC document" className="max-h-[300px] rounded object-contain w-full select-none pointer-events-none" draggable={false} onContextMenu={(e) => e.preventDefault()} />
                      </div>
                      
                      <div className="flex sm:flex-col gap-3 justify-center">
                        <button
                          onClick={() => handleAction(req, 'approved')}
                          disabled={processingId === req.timestamp}
                          className={cn(
                            "flex-1 sm:flex-none inline-flex items-center justify-center px-4 py-2 border border-transparent text-sm font-medium rounded-lg text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 transition-colors",
                            req.status === 'approved' ? "bg-green-500 ring-2 ring-offset-2 ring-green-600 hover:bg-green-600" : "bg-green-600 hover:bg-green-700"
                          )}
                        >
                          <CheckCircle2 className="w-4 h-4 mr-2" /> {req.status === 'approved' ? t('ver_btnApprovedChange') : t('ver_btnApprove')}
                        </button>
                        <button
                          onClick={() => handleAction(req, 'rejected')}
                          disabled={processingId === req.timestamp}
                          className={cn(
                            "flex-1 sm:flex-none inline-flex items-center justify-center px-4 py-2 border text-sm font-medium rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 transition-colors",
                            req.status === 'rejected' 
                              ? "border-red-400 text-red-700 bg-red-100 ring-2 ring-offset-2 ring-red-400 hover:bg-red-200" 
                              : "border-gray-300 text-gray-700 bg-white hover:bg-gray-50 focus:ring-gray-500"
                          )}
                        >
                          <XCircle className="w-4 h-4 mr-2" /> {req.status === 'rejected' ? t('ver_btnRejectedChange') : t('ver_btnReject')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
