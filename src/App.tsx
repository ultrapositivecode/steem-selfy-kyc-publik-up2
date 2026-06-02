import React, { useState, useEffect } from 'react';
import { ApplicantView } from './components/ApplicantView';
import { VerifierView } from './components/VerifierView';
import { Shield, User, LogIn, Globe, Clock, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { cn } from './lib/utils';
import { useI18n } from './lib/i18n';
import { getBlockchainTimeOffset } from './lib/api';

export default function App() {
  const [activeTab, setActiveTab] = useState<'applicant' | 'verifier'>('applicant');
  const [username, setUsername] = useState<string>('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [showTestArea, setShowTestArea] = useState(false);
  
  const [timeOffset, setTimeOffset] = useState<number | null>(null);
  const [isCheckingTime, setIsCheckingTime] = useState(false);
  
  const { t, lang, setLang } = useI18n();

  useEffect(() => {
    const checkTime = async () => {
      setIsCheckingTime(true);
      const offset = await getBlockchainTimeOffset();
      setTimeOffset(offset);
      setIsCheckingTime(false);
    };
    checkTime();
    
    const interval = setInterval(checkTime, 60000); // Check every minute
    return () => clearInterval(interval);
  }, []);

  const formatOffset = (offsetMs: number) => {
    const sec = Math.abs(offsetMs) / 1000;
    if (sec < 60) return `${sec.toFixed(1)}s`;
    return `${(sec / 60).toFixed(1)}m`;
  };

  const renderTimeIndicator = () => {
    if (isCheckingTime && timeOffset === null) {
      return (
        <div className="flex items-center text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded-md" title={t('header_timeSyncing')}>
          <Clock className="w-3.5 h-3.5 mr-1 animate-pulse" />
          <span className="hidden sm:inline">{t('header_timeSyncing')}</span>
        </div>
      );
    }
    
    if (timeOffset !== null) {
      const isDiverged = Math.abs(timeOffset) > 30000; // 30 seconds
      return (
        <div className={cn("flex items-center text-xs px-2 py-1 rounded-md", isDiverged ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600")}
             title={isDiverged ? t('header_timeSyncErr') + formatOffset(timeOffset) : t('header_timeSyncOk')}>
          {isDiverged ? <AlertTriangle className="w-3.5 h-3.5 mr-1" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
          <span className="hidden sm:inline">{isDiverged ? formatOffset(timeOffset) : "Sync OK"}</span>
        </div>
      );
    }
    return null;
  };

  // Спрощений стейт логіну для тестування обох ролей
  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (username.trim()) setIsLoggedIn(true);
  };

  const handleTestKeychain = async () => {
    if (!username.trim()) {
      alert("Please provide Steem Username for testing");
      return;
    }
    
    setIsTesting(true);
    try {
      if (!window.steem_keychain && !window.hive_keychain && !window.whalevault) {
        throw new Error("Keychain extension not found");
      }
      
      const { broadcastCustomJson } = await import('./lib/keychain');
      const testPayload = { message: "Test Keychain Connection", timestamp: Date.now() };
      
      await broadcastCustomJson(username, 'kyc_test_v1', testPayload);
      alert("Test broadcast successful!");
    } catch (err: any) {
      console.error(err);
      alert("Test Error: " + (err.message || String(err)));
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 font-sans text-gray-900 pb-12">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center space-x-2">
              <Shield className="w-7 h-7 text-blue-600" />
              <span className="text-lg font-bold tracking-tight text-gray-900">{t('appTitle')}</span>
              <div className="ml-4">{renderTimeIndicator()}</div>
            </div>
            
            <div className="flex items-center space-x-4">
              <div className="flex items-center bg-gray-100 rounded-lg px-2 py-1 text-sm font-medium border border-gray-200">
                <Globe className="w-4 h-4 text-gray-500 mr-2" />
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value as any)}
                  className="bg-transparent border-none focus:ring-0 text-gray-700 font-medium cursor-pointer py-1"
                >
                  <option value="uk">Українська</option>
                  <option value="en">English</option>
                  <option value="pl">Polski</option>
                  <option value="es">Español</option>
                  <option value="fr">Français</option>
                  <option value="de">Deutsch</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                  <option value="bn">বাংলা (Bengali)</option>
                  <option value="ja">日本語 (Japanese)</option>
                  <option value="ko">한국어 (Korean)</option>
                  <option value="zh">中文 (Chinese)</option>
                </select>
              </div>

              {isLoggedIn ? (
                <>
                  <span className="text-sm font-medium text-gray-600 px-3 py-1 bg-gray-100 rounded-full flex items-center">
                    <User className="w-4 h-4 mr-1.5 text-gray-500" />
                    @{username}
                  </span>
                  <button 
                    onClick={() => setIsLoggedIn(false)}
                    className="text-sm text-gray-500 hover:text-gray-700 font-medium"
                  >
                    {t('logout')}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8">
        {!isLoggedIn ? (
          <div className="max-w-md mx-auto mt-20 bg-white p-8 rounded-2xl shadow-sm border border-gray-100">
            <div className="text-center mb-8">
              <Shield className="w-12 h-12 text-blue-600 mx-auto mb-4" />
              <h2 className="text-2xl font-bold tracking-tight">{t('signInTitle')}</h2>
              <p className="text-sm text-gray-500 mt-2">{t('signInDesc')}</p>
            </div>
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('usernameLabel')}</label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-3 flex items-center text-gray-500 font-medium select-none">@</span>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="pl-8 w-full border-gray-300 rounded-lg shadow-sm focus:ring-blue-500 focus:border-blue-500 text-sm py-2.5 border"
                    placeholder="steemitblog"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full flex justify-center items-center py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 focus:outline-none transition-colors"
              >
                <LogIn className="w-4 h-4 mr-2" /> {t('signInBtn')}
              </button>

              <div className="pt-2 flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => setShowTestArea(!showTestArea)}
                  className="text-[10px] text-gray-300 hover:text-gray-500 transition-colors bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-100"
                  title={t('testExplainText')}
                >
                  {t('testExplainBtn')}
                </button>
                
                {showTestArea && (
                  <div className="mt-4 p-4 bg-yellow-50 border border-yellow-100 rounded-lg animate-in fade-in slide-in-from-top-2 duration-300">
                    <p className="text-[11px] text-yellow-700 mb-3 text-center leading-relaxed">
                      {t('testExplainText')}
                    </p>
                    <button
                      type="button"
                      onClick={handleTestKeychain}
                      disabled={isTesting}
                      className="w-full flex justify-center items-center py-2 px-3 border border-yellow-200 rounded-md shadow-sm text-xs font-medium text-yellow-800 bg-white hover:bg-yellow-100 focus:outline-none transition-colors disabled:opacity-50"
                    >
                      {isTesting ? t('testing') : t('testKeychainBtn')}
                    </button>
                  </div>
                )}
              </div>
            </form>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Tabs */}
            <div className="flex justify-center">
              <div className="bg-gray-200/50 p-1 rounded-xl inline-flex space-x-1">
                <button
                  onClick={() => setActiveTab('applicant')}
                  className={cn(
                    "px-6 py-2 rounded-lg text-sm font-medium transition-all duration-200",
                    activeTab === 'applicant' 
                      ? "bg-white text-gray-900 shadow-sm ring-1 ring-gray-900/5" 
                      : "text-gray-600 hover:text-gray-900 hover:bg-gray-200"
                  )}
                >
                  {t('applicantTab')}
                </button>
                <button
                  onClick={() => setActiveTab('verifier')}
                  className={cn(
                    "px-6 py-2 rounded-lg text-sm font-medium transition-all duration-200",
                    activeTab === 'verifier' 
                      ? "bg-white text-gray-900 shadow-sm ring-1 ring-gray-900/5" 
                      : "text-gray-600 hover:text-gray-900 hover:bg-gray-200"
                  )}
                >
                  {t('verifierTab')}
                </button>
              </div>
            </div>

            {/* Main Content Area */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200/60 p-6 sm:p-10">
              {activeTab === 'applicant' ? (
                <ApplicantView currentUser={username} />
              ) : (
                <VerifierView currentUser={username} />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
