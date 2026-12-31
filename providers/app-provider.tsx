import createContextHook from '@nkzw/create-context-hook';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Alert, AppState } from 'react-native';
import {
  LicenseData, apiService, getMemberSession, clearMemberSession, checkMemberSessionRemote, SIGNED_OUT_REASON_KEY,
} from '@/services/api';
import signalsMonitor, { SignalLog } from '@/services/signals-monitor';
import databaseSignalsPollingService, { DatabaseSignal } from '@/services/database-signals-polling';
import { mqttSignalsService } from '@/services/mqtt-signals';

export interface User {
  mentorId: string;
  email: string;
}

export interface EA {
  id: string;
  name: string;
  licenseKey: string;
  status: 'connected' | 'disconnected';
  description?: string;
  phoneSecretKey?: string;
  userData?: LicenseData;
}

export interface MTAccount {
  type: 'MT4' | 'MT5';
  login: string;
  server: string;
  connected: boolean;
}

export interface MT4Account {
  login: string;
  password: string;
  server: string;
  connected: boolean;
}

export interface MT5Account {
  login?: string;
  password?: string;
  server: string;
  connected: boolean;
  /** Api2Trade MT5 session UUID. When present, signals for MT5 symbols are
   *  routed through Api2Trade (apiService.sendMT5Trade) instead of the WebView. */
  uuid?: string;
}

export interface ActiveSymbol {
  symbol: string;
  lotSize: string;
  direction: 'BUY' | 'SELL' | 'BOTH';
  platform: 'MT4' | 'MT5';
  numberOfTrades: string;
  activatedAt: Date;
}

export interface MT4Symbol {
  symbol: string;
  lotSize: string;
  direction: 'BUY' | 'SELL' | 'BOTH';
  numberOfTrades: string;
  activatedAt: Date;
}

export interface MT5Symbol {
  symbol: string;
  lotSize: string;
  direction: 'BUY' | 'SELL' | 'BOTH';
  numberOfTrades: string;
  activatedAt: Date;
}

interface AppState {
  user: User | null;
  eas: EA[];
  mtAccount: MTAccount | null;
  mt4Account: MT4Account | null;
  mt5Account: MT5Account | null;
  isFirstTime: boolean;
  /** True once saved data has been read (whatever it held). The access gate waits for it. */
  isHydrated: boolean;
  activeSymbols: ActiveSymbol[];
  mt4Symbols: MT4Symbol[];
  mt5Symbols: MT5Symbol[];
  isBotActive: boolean;
  signalLogs: SignalLog[];
  isSignalsMonitoring: boolean;
  newSignal: SignalLog | null;
  tradingSignal: SignalLog | null;
  showTradingWebView: boolean;
  databaseSignal: DatabaseSignal | null;
  isDatabaseSignalsPolling: boolean;
  heroHidden: boolean;
  setHeroHidden: (hidden: boolean) => void;
  setUser: (user: User) => void;
  addEA: (ea: EA) => Promise<boolean>;
  removeEA: (id: string) => Promise<boolean>;
  setActiveEA: (id: string) => Promise<void>;
  setMTAccount: (account: MTAccount) => void;
  setMT4Account: (account: MT4Account) => void;
  setMT5Account: (account: MT5Account) => void;
  clearMT5Account: () => void;
  ensureMT5Connected: () => Promise<string | null>;
  executeManualTrade: (params: { symbol: string; action: 'BUY' | 'SELL'; lotSize?: string; numberOfTrades?: string }) => Promise<{ ok: boolean; placed: number; error?: string }>;
  isTestFlightRunning: boolean;
  testFlightStatus: string | null;
  configureAndStart: (config: { symbols: string[]; lotSize: string; numberOfTrades: string; direction?: string }) => Promise<void>;
  stopTestFlight: () => Promise<void>;
  setIsFirstTime: (isFirstTime: boolean) => void;
  activateSymbol: (symbolConfig: Omit<ActiveSymbol, 'activatedAt'>) => void;
  activateMT4Symbol: (symbolConfig: Omit<MT4Symbol, 'activatedAt'>) => void;
  activateMT5Symbol: (symbolConfig: Omit<MT5Symbol, 'activatedAt'>) => void;
  deactivateSymbol: (symbol: string) => void;
  deactivateMT4Symbol: (symbol: string) => void;
  deactivateMT5Symbol: (symbol: string) => void;
  setBotActive: (active: boolean) => void;
  requestOverlayPermission: () => Promise<boolean>;
  startSignalsMonitoring: (phoneSecret: string) => void;
  stopSignalsMonitoring: () => void;
  clearSignalLogs: () => void;
  dismissNewSignal: () => void;
  setTradingSignal: (signal: SignalLog | null) => void;
  setShowTradingWebView: (show: boolean) => void;
}

export const [AppProvider, useApp] = createContextHook<AppState>(() => {
  const [user, setUserState] = useState<User | null>(null);
  const [eas, setEAs] = useState<EA[]>([]);
  const [mtAccount, setMTAccountState] = useState<MTAccount | null>(null);
  const [mt4Account, setMT4AccountState] = useState<MT4Account | null>(null);
  const [mt5Account, setMT5AccountState] = useState<MT5Account | null>(null);
  const [isFirstTime, setIsFirstTimeState] = useState<boolean>(true);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [activeSymbols, setActiveSymbols] = useState<ActiveSymbol[]>([]);
  const [mt4Symbols, setMT4Symbols] = useState<MT4Symbol[]>([]);
  const [mt5Symbols, setMT5Symbols] = useState<MT5Symbol[]>([]);
  const [isBotActive, setIsBotActive] = useState<boolean>(false);
  const [signalLogs, setSignalLogs] = useState<SignalLog[]>([]);
  const [isSignalsMonitoring, setIsSignalsMonitoring] = useState<boolean>(false);
  const [newSignal, setNewSignal] = useState<SignalLog | null>(null);
  const [tradingSignal, setTradingSignal] = useState<SignalLog | null>(null);
  const [showTradingWebView, setShowTradingWebView] = useState<boolean>(false);
  const [databaseSignal, setDatabaseSignal] = useState<DatabaseSignal | null>(null);
  const [isDatabaseSignalsPolling, setIsDatabaseSignalsPolling] = useState<boolean>(false);
  const [heroHidden, setHeroHiddenState] = useState<boolean>(false);

  // Refs for latest symbol arrays — used in database signal handler to avoid stale closures
  const activeSymbolsRef = useRef<ActiveSymbol[]>([]);
  const mt4SymbolsRef = useRef<MT4Symbol[]>([]);
  const mt5SymbolsRef = useRef<MT5Symbol[]>([]);
  const mt4AccountRef = useRef<MT4Account | null>(null);
  const mt5AccountRef = useRef<MT5Account | null>(null);
  const easRef = useRef<EA[]>([]);
  useEffect(() => { activeSymbolsRef.current = activeSymbols; }, [activeSymbols]);
  useEffect(() => { mt4SymbolsRef.current = mt4Symbols; }, [mt4Symbols]);
  useEffect(() => { mt5SymbolsRef.current = mt5Symbols; }, [mt5Symbols]);
  useEffect(() => { mt4AccountRef.current = mt4Account; }, [mt4Account]);
  useEffect(() => { mt5AccountRef.current = mt5Account; }, [mt5Account]);
  useEffect(() => { easRef.current = eas; }, [eas]);

  // Robot/EA name stamped as the comment on every order it places.
  const robotName = (): string => (easRef.current[0]?.name || 'EA Mobile Connect').slice(0, 31);

  // Load persisted data on mount
  useEffect(() => {
    loadPersistedData();
  }, []);

  const loadPersistedData = async () => {
    try {
      console.log('Loading persisted data...');

      // Load all data in parallel but handle each independently
      const [userData, easData, mtData, mt4Data, mt5Data, firstTimeData, activeSymbolsData, mt4SymbolsData, mt5SymbolsData, botActiveData, heroHiddenData] = await Promise.allSettled([
        AsyncStorage.getItem('user'),
        AsyncStorage.getItem('eas'),
        AsyncStorage.getItem('mtAccount'),
        AsyncStorage.getItem('mt4Account'),
        AsyncStorage.getItem('mt5Account'),
        AsyncStorage.getItem('isFirstTime'),
        AsyncStorage.getItem('activeSymbols'),
        AsyncStorage.getItem('mt4Symbols'),
        AsyncStorage.getItem('mt5Symbols'),
        AsyncStorage.getItem('isBotActive'),
        AsyncStorage.getItem('heroHidden')
      ]);

      // Handle user data
      if (userData.status === 'fulfilled' && userData.value) {
        try {
          const parsed = JSON.parse(userData.value);
          if (parsed && typeof parsed === 'object') {
            setUserState(parsed);
            console.log('User data loaded successfully');
          }
        } catch (parseError) {
          console.error('Error parsing user data:', parseError);
          AsyncStorage.removeItem('user').catch(console.error);
        }
      }

      // Handle EAs data
      if (easData.status === 'fulfilled' && easData.value) {
        try {
          const parsed = JSON.parse(easData.value);
          if (Array.isArray(parsed)) {
            setEAs(parsed);
            console.log('EAs data loaded successfully:', parsed.length);
          } else {
            setEAs([]);
          }
        } catch (parseError) {
          console.error('Error parsing EAs data:', parseError);
          AsyncStorage.removeItem('eas').catch(console.error);
          setEAs([]);
        }
      }

      // Handle MT account data
      if (mtData.status === 'fulfilled' && mtData.value) {
        try {
          const parsed = JSON.parse(mtData.value);
          if (parsed && typeof parsed === 'object') {
            setMTAccountState(parsed);
            console.log('MT account data loaded successfully');
          }
        } catch (parseError) {
          console.error('Error parsing MT account data:', parseError);
          AsyncStorage.removeItem('mtAccount').catch(console.error);
        }
      }

      // Handle MT4 account data
      if (mt4Data.status === 'fulfilled' && mt4Data.value) {
        try {
          const parsed = JSON.parse(mt4Data.value);
          if (parsed && typeof parsed === 'object') {
            setMT4AccountState(parsed);
            console.log('MT4 account data loaded successfully');
          }
        } catch (parseError) {
          console.error('Error parsing MT4 account data:', parseError);
          AsyncStorage.removeItem('mt4Account').catch(console.error);
        }
      }

      // Handle MT5 account data
      if (mt5Data.status === 'fulfilled' && mt5Data.value) {
        try {
          const parsed = JSON.parse(mt5Data.value);
          if (parsed && typeof parsed === 'object') {
            setMT5AccountState(parsed);
            console.log('MT5 account data loaded successfully');
          }
        } catch (parseError) {
          console.error('Error parsing MT5 account data:', parseError);
          AsyncStorage.removeItem('mt5Account').catch(console.error);
        }
      }

      // Handle first time flag
      if (firstTimeData.status === 'fulfilled' && firstTimeData.value !== null) {
        try {
          const parsed = JSON.parse(firstTimeData.value);
          if (typeof parsed === 'boolean') {
            setIsFirstTimeState(parsed);
            console.log('First time flag loaded successfully:', parsed);
          }
        } catch (parseError) {
          console.error('Error parsing first time data:', parseError);
          AsyncStorage.removeItem('isFirstTime').catch(console.error);
        }
      }

      // Handle active symbols
      if (activeSymbolsData.status === 'fulfilled' && activeSymbolsData.value) {
        try {
          const parsed = JSON.parse(activeSymbolsData.value);
          if (Array.isArray(parsed)) {
            const symbolsWithDates = parsed.map((symbol: any) => {
              try {
                return {
                  ...symbol,
                  activatedAt: new Date(symbol.activatedAt)
                };
              } catch {
                return {
                  ...symbol,
                  activatedAt: new Date()
                };
              }
            });
            setActiveSymbols(symbolsWithDates);
            console.log('Active symbols loaded successfully:', symbolsWithDates.length);
          } else {
            setActiveSymbols([]);
          }
        } catch (parseError) {
          console.error('Error parsing active symbols data:', parseError);
          AsyncStorage.removeItem('activeSymbols').catch(console.error);
          setActiveSymbols([]);
        }
      }

      // Handle MT4 symbols
      if (mt4SymbolsData.status === 'fulfilled' && mt4SymbolsData.value) {
        try {
          const parsed = JSON.parse(mt4SymbolsData.value);
          if (Array.isArray(parsed)) {
            const symbolsWithDates = parsed.map((symbol: any) => {
              try {
                return {
                  ...symbol,
                  activatedAt: new Date(symbol.activatedAt)
                };
              } catch {
                return {
                  ...symbol,
                  activatedAt: new Date()
                };
              }
            });
            setMT4Symbols(symbolsWithDates);
            console.log('MT4 symbols loaded successfully:', symbolsWithDates.length);
          } else {
            setMT4Symbols([]);
          }
        } catch (parseError) {
          console.error('Error parsing MT4 symbols data:', parseError);
          AsyncStorage.removeItem('mt4Symbols').catch(console.error);
          setMT4Symbols([]);
        }
      }

      // Handle MT5 symbols
      if (mt5SymbolsData.status === 'fulfilled' && mt5SymbolsData.value) {
        try {
          const parsed = JSON.parse(mt5SymbolsData.value);
          if (Array.isArray(parsed)) {
            const symbolsWithDates = parsed.map((symbol: any) => {
              try {
                return {
                  ...symbol,
                  activatedAt: new Date(symbol.activatedAt)
                };
              } catch {
                return {
                  ...symbol,
                  activatedAt: new Date()
                };
              }
            });
            setMT5Symbols(symbolsWithDates);
            console.log('MT5 symbols loaded successfully:', symbolsWithDates.length);
          } else {
            setMT5Symbols([]);
          }
        } catch (parseError) {
          console.error('Error parsing MT5 symbols data:', parseError);
          AsyncStorage.removeItem('mt5Symbols').catch(console.error);
          setMT5Symbols([]);
        }
      }

      // Handle bot active state
      if (botActiveData.status === 'fulfilled' && botActiveData.value !== null) {
        try {
          const parsed = JSON.parse(botActiveData.value);
          if (typeof parsed === 'boolean') {
            setIsBotActive(parsed);
            console.log('Bot active state loaded successfully:', parsed);
          }
        } catch (parseError) {
          console.error('Error parsing bot active data:', parseError);
          AsyncStorage.removeItem('isBotActive').catch(console.error);
        }
      }

      if (heroHiddenData.status === 'fulfilled' && heroHiddenData.value !== null) {
        try {
          const parsed = JSON.parse(heroHiddenData.value);
          if (typeof parsed === 'boolean') setHeroHiddenState(parsed);
        } catch (e) {
          console.error('Error parsing heroHidden:', e);
          AsyncStorage.removeItem('heroHidden').catch(console.error);
        }
      }

      console.log('Persisted data loading completed');
    } catch (error) {
      console.error('Critical error loading persisted data:', error);
      // Reset to safe default state
      setUserState(null);
      setEAs([]);
      setMTAccountState(null);
      setMT4AccountState(null);
      setMT5AccountState(null);
      setIsFirstTimeState(true);
      setActiveSymbols([]);
      setMT4Symbols([]);
      setMT5Symbols([]);
      setIsBotActive(false);
    } finally {
      setIsHydrated(true);
    }
  };

  const setUser = useCallback(async (newUser: User) => {
    setUserState(newUser);
    try {
      await AsyncStorage.setItem('user', JSON.stringify(newUser));
    } catch (error) {
      console.error('Error saving user:', error);
    }
  }, []);

  // ── MEMBER SESSION CHECK ON EVERY OPEN (28 Oct 2026) ──
  // EMC's server decides, not this device: the stored session is sent to
  // /api/auth/session/ and only its answer can sign someone out. A member who
  // signed in on another device since (newest sign-in wins), or whose account
  // is no longer paid, is signed out here. Network trouble keeps them in.
  const verifyingRef = useRef(false);
  const verifySession = useCallback(async () => {
    const email = user?.email;
    if (!email || verifyingRef.current) return;
    verifyingRef.current = true;
    const signOut = async (reason: string) => {
      console.log('Session not valid, signing out:', reason);
      setUserState(null);
      setEAs([]);
      await AsyncStorage.multiRemove(['user', 'eas']).catch(() => {});
      await clearMemberSession();
      await AsyncStorage.setItem(SIGNED_OUT_REASON_KEY, reason).catch(() => {});
    };
    try {
      let session = await getMemberSession();
      if (!session) {
        // Signed in before sessions existed: get one quietly with the stored
        // email. Only the account itself (gone or unpaid) can sign them out.
        const account = await apiService.authenticate({ email });
        if (account.status === 'not_found' || !account.paid) {
          await signOut('not_found');
          return;
        }
        session = await getMemberSession();
        if (!session) return;
      }
      const verdict = await checkMemberSessionRemote(email, session);
      if (!verdict || verdict.ok) return;
      if (verdict.reason === 'signed_in_elsewhere' || verdict.reason === 'unpaid' || verdict.reason === 'not_found') {
        await signOut(verdict.reason);
      }
      // Anything else (no_session) is about the session, not the member: keep them in.
    } catch (e) {
      console.warn('Session check skipped (network):', e);
    } finally {
      verifyingRef.current = false;
    }
  }, [user?.email]);

  useEffect(() => {
    if (!isHydrated || !user?.email) return;
    verifySession();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') verifySession();
    });
    return () => sub.remove();
  }, [isHydrated, user?.email, verifySession]);

  const addEA = useCallback(async (ea: EA) => {
    try {
      console.log('Adding EA:', ea.name, 'Current EAs count:', eas.length);

      // Validate EA object
      if (!ea || !ea.id || !ea.name || !ea.licenseKey) {
        console.error('Invalid EA object:', ea);
        return false;
      }

      // Check for duplicates with current state
      const existingEA = eas.find(existingEa =>
        existingEa.licenseKey.toLowerCase().trim() === ea.licenseKey.toLowerCase().trim() ||
        existingEa.id === ea.id
      );

      if (existingEA) {
        console.warn('Attempted to add duplicate EA:', ea.name);
        return false;
      }

      const updatedEAs = [...eas, ea];
      console.log('Saving EAs to storage, count:', updatedEAs.length);

      // Save to AsyncStorage with error handling
      try {
        await AsyncStorage.setItem('eas', JSON.stringify(updatedEAs));
        console.log('EAs saved to AsyncStorage successfully');
      } catch (storageError) {
        console.error('Failed to save EAs to AsyncStorage:', storageError);
        return false;
      }

      // Update state after successful storage save
      setEAs(updatedEAs);
      console.log('EA added successfully:', ea.name, 'Total EAs:', updatedEAs.length);

      return true;
    } catch (error) {
      console.error('Critical error adding EA:', error);
      return false;
    }
  }, [eas]);

  const removeEA = useCallback(async (id: string) => {
    try {
      const updatedEAs = eas.filter(ea => ea.id !== id);
      await AsyncStorage.setItem('eas', JSON.stringify(updatedEAs));
      setEAs(updatedEAs);
      console.log('EA removed successfully:', id);
      return true;
    } catch (error) {
      console.error('Error removing EA:', error);
      return false;
    }
  }, [eas]);

  const setActiveEA = useCallback(async (id: string) => {
    try {
      console.log('Setting active EA by id:', id);
      const index = eas.findIndex(e => e.id === id);
      if (index <= 0) {
        console.log('Active EA already first or not found, index:', index);
        return;
      }
      const reordered = [eas[index], ...eas.slice(0, index), ...eas.slice(index + 1)];
      await AsyncStorage.setItem('eas', JSON.stringify(reordered));
      setEAs(reordered);
      console.log('Active EA set. New first EA:', reordered[0]?.name);
    } catch (error) {
      console.error('Error setting active EA:', error);
    }
  }, [eas]);

  const setMTAccount = useCallback(async (account: MTAccount) => {
    setMTAccountState(account);
    try {
      await AsyncStorage.setItem('mtAccount', JSON.stringify(account));
    } catch (error) {
      console.error('Error saving MT account:', error);
    }
  }, []);

  const setMT4Account = useCallback(async (account: MT4Account) => {
    setMT4AccountState(account);
    try {
      await AsyncStorage.setItem('mt4Account', JSON.stringify(account));
      console.log('MT4 account saved successfully');
    } catch (error) {
      console.error('Error saving MT4 account:', error);
    }
  }, []);

  const setMT5Account = useCallback(async (account: MT5Account) => {
    setMT5AccountState(account);
    try {
      await AsyncStorage.setItem('mt5Account', JSON.stringify(account));
      console.log('MT5 account saved successfully');
    } catch (error) {
      console.error('Error saving MT5 account:', error);
    }
  }, []);

  const reconnectInFlightRef = useRef<Promise<string | null> | null>(null);
  // Verify the MT5 session is live and, if not, silently reconnect under the
  // SAME UUID from stored credentials. Deduped so a burst of callers triggers
  // ONE reconnect. Persists the refreshed handle + an honest connected state.
  const ensureMT5Connected = useCallback(async (): Promise<string | null> => {
    const acc = mt5AccountRef.current;
    if (!acc?.uuid || !acc?.login || !acc?.password || !acc?.server) return acc?.uuid ?? null;
    if (reconnectInFlightRef.current) return reconnectInFlightRef.current;
    const run = (async () => {
      try {
        const r = await apiService.reconnectMT5(acc.uuid!, acc.server, acc.login, acc.password);
        if (r.uuid !== acc.uuid || !acc.connected) {
          setMT5Account({ ...acc, uuid: r.uuid, connected: true });
        }
        return r.uuid;
      } catch {
        // Reconnect truly failed → reflect reality in the UI (not on a blip).
        if (acc.connected) setMT5Account({ ...acc, connected: false });
        return null;
      } finally {
        reconnectInFlightRef.current = null;
      }
    })();
    reconnectInFlightRef.current = run;
    return run;
  }, [setMT5Account]);

  // Layer 4 (hydration): once loaded, if an account is saved as connected, probe
  // + reconnect once so a session that died while the app was closed is healed.
  const didHydrateReconnectRef = useRef(false);
  useEffect(() => {
    if (didHydrateReconnectRef.current) return;
    if (mt5Account?.uuid && mt5Account.connected) {
      didHydrateReconnectRef.current = true;
      ensureMT5Connected();
    }
  }, [mt5Account?.uuid, mt5Account?.connected, ensureMT5Connected]);

  // Report live MT5 status to the Free-App admin site: 'connect' + a 45s
  // heartbeat while connected, and 'disconnect' when the session ends. Lives in
  // the provider (always mounted) so it pings regardless of the active screen.
  useEffect(() => {
    const email = user?.email || '';
    const login = mt5Account?.login || '';
    const server = mt5Account?.server || '';
    if (!mt5Account?.connected || !email || !login || !server) return;
    apiService.reportMT5Connection(email, login, server, 'connect');
    const t = setInterval(() => {
      apiService.reportMT5Connection(email, login, server, 'heartbeat');
    }, 45000);
    return () => {
      clearInterval(t);
      apiService.reportMT5Connection(email, login, server, 'disconnect');
    };
  }, [mt5Account?.connected, mt5Account?.login, mt5Account?.server, user?.email]);

  const clearMT5Account = useCallback(async () => {
    setMT5AccountState(null);
    try {
      await AsyncStorage.removeItem('mt5Account');
      console.log('MT5 account cleared');
    } catch (error) {
      console.error('Error clearing MT5 account:', error);
    }
  }, []);

  const setIsFirstTime = useCallback(async (value: boolean) => {
    setIsFirstTimeState(value);
    try {
      await AsyncStorage.setItem('isFirstTime', JSON.stringify(value));
    } catch (error) {
      console.error('Error saving first time flag:', error);
    }
  }, []);

  const activateSymbol = useCallback(async (symbolConfig: Omit<ActiveSymbol, 'activatedAt'>) => {
    const newActiveSymbol: ActiveSymbol = {
      ...symbolConfig,
      activatedAt: new Date()
    };

    // Ensure single-platform config per symbol: remove from MT4/MT5 lists
    setMT4Symbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('mt4Symbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving MT4 symbols:', error);
      });
      return updated;
    });
    setMT5Symbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('mt5Symbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving MT5 symbols:', error);
      });
      return updated;
    });

    setActiveSymbols(currentSymbols => {
      const filteredSymbols = currentSymbols.filter(s => s.symbol !== symbolConfig.symbol);
      const updatedSymbols = [...filteredSymbols, newActiveSymbol];

      AsyncStorage.setItem('activeSymbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving active symbols:', error);
      });

      return updatedSymbols;
    });
  }, []);

  const deactivateSymbol = useCallback(async (symbol: string) => {
    setActiveSymbols(currentSymbols => {
      const updatedSymbols = currentSymbols.filter(s => s.symbol !== symbol);

      AsyncStorage.setItem('activeSymbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving active symbols:', error);
      });

      return updatedSymbols;
    });
  }, []);

  const activateMT4Symbol = useCallback(async (symbolConfig: Omit<MT4Symbol, 'activatedAt'>) => {
    const newActiveSymbol: MT4Symbol = {
      ...symbolConfig,
      activatedAt: new Date()
    };

    // Ensure single-platform config per symbol: clear legacy and MT5 entries
    setActiveSymbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('activeSymbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving active symbols:', error);
      });
      return updated;
    });
    setMT5Symbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('mt5Symbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving MT5 symbols:', error);
      });
      return updated;
    });

    setMT4Symbols(currentSymbols => {
      const filteredSymbols = currentSymbols.filter(s => s.symbol !== symbolConfig.symbol);
      const updatedSymbols = [...filteredSymbols, newActiveSymbol];

      AsyncStorage.setItem('mt4Symbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving MT4 symbols:', error);
      });

      console.log('MT4 symbol activated:', symbolConfig.symbol);
      return updatedSymbols;
    });
  }, []);

  const activateMT5Symbol = useCallback(async (symbolConfig: Omit<MT5Symbol, 'activatedAt'>) => {
    const newActiveSymbol: MT5Symbol = {
      ...symbolConfig,
      activatedAt: new Date()
    };

    // Ensure single-platform config per symbol: clear legacy and MT4 entries
    setActiveSymbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('activeSymbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving active symbols:', error);
      });
      return updated;
    });
    setMT4Symbols(current => {
      const updated = current.filter(s => s.symbol !== symbolConfig.symbol);
      AsyncStorage.setItem('mt4Symbols', JSON.stringify(updated)).catch(error => {
        console.error('Error saving MT4 symbols:', error);
      });
      return updated;
    });

    setMT5Symbols(currentSymbols => {
      const filteredSymbols = currentSymbols.filter(s => s.symbol !== symbolConfig.symbol);
      const updatedSymbols = [...filteredSymbols, newActiveSymbol];

      AsyncStorage.setItem('mt5Symbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving MT5 symbols:', error);
      });

      console.log('MT5 symbol activated:', symbolConfig.symbol);
      return updatedSymbols;
    });
  }, []);

  const deactivateMT4Symbol = useCallback(async (symbol: string) => {
    setMT4Symbols(currentSymbols => {
      const updatedSymbols = currentSymbols.filter(s => s.symbol !== symbol);

      AsyncStorage.setItem('mt4Symbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving MT4 symbols:', error);
      });

      console.log('MT4 symbol deactivated:', symbol);
      return updatedSymbols;
    });
  }, []);

  const deactivateMT5Symbol = useCallback(async (symbol: string) => {
    setMT5Symbols(currentSymbols => {
      const updatedSymbols = currentSymbols.filter(s => s.symbol !== symbol);

      AsyncStorage.setItem('mt5Symbols', JSON.stringify(updatedSymbols)).catch(error => {
        console.error('Error saving MT5 symbols:', error);
      });

      console.log('MT5 symbol deactivated:', symbol);
      return updatedSymbols;
    });
  }, []);

  const requestOverlayPermission = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') {
      return true;
    }

    try {
      console.log('Requesting overlay permission for Android...');

      return new Promise((resolve) => {
        Alert.alert(
          'Permission Required',
          'This app needs permission to draw over other apps to show trading notifications. Please enable "Display over other apps" in the next screen.',
          [
            {
              text: 'Cancel',
              style: 'cancel',
              onPress: () => {
                console.log('Overlay permission cancelled');
                resolve(false);
              }
            },
            {
              text: 'Open Settings',
              onPress: () => {
                console.log('Opening overlay permission settings...');
                // Mock permission granted for demo
                setTimeout(() => {
                  console.log('Overlay permission granted (mock)');
                  resolve(true);
                }, 1000);
              }
            }
          ]
        );
      });
    } catch (error) {
      console.error('Error requesting overlay permission:', error);
      return false;
    }
  }, []);

  // ── Api2Trade auto-trade routing ──
  // When an MT5 Api2Trade session is connected (mt5Account.uuid present), MT5
  // signals are placed directly through apiService.sendMT5Trade instead of the
  // trading WebView. MT4 — and any case where there's no uuid or the API call
  // fails — falls back to the existing WebView path (setTradingSignal +
  // setShowTradingWebView), which is left completely intact.
  const executeViaApi2Trade = useCallback(async (
    signal: SignalLog,
    symbolConfig: { lotSize: string; direction: 'BUY' | 'SELL' | 'BOTH'; numberOfTrades: string },
  ): Promise<boolean> => {
    if (!mt5Account?.uuid) return false;

    let action = (signal.action || '').toUpperCase();
    if (symbolConfig.direction === 'BUY') action = 'BUY';
    else if (symbolConfig.direction === 'SELL') action = 'SELL';
    if (action !== 'BUY' && action !== 'SELL') {
      console.warn('[Api2Trade] Unresolved trade direction for signal:', signal.asset, signal.action);
      return false;
    }

    const volume = parseFloat(String(symbolConfig.lotSize ?? '').replace(',', '.')) || 0.01;
    const count = parseInt(symbolConfig.numberOfTrades, 10) || 1;
    const operation: 'Buy' | 'Sell' = action === 'BUY' ? 'Buy' : 'Sell';

    console.log(`[Api2Trade] Firing ${count}x ${operation} ${signal.asset} @ ${volume} lots via API`);

    try {
      for (let i = 0; i < count; i++) {
        await apiService.sendMT5Trade({
          id: mt5Account.uuid,
          action: 'open',
          symbol: signal.asset,
          operation,
          volume,
          comment: robotName(),
        });
        console.log(`[Api2Trade] Order ${i + 1}/${count} placed`);
      }
      console.log(`[Api2Trade] All ${count} order(s) executed for ${signal.asset}`);
      return true;
    } catch (e: any) {
      console.error('[Api2Trade] Trade failed:', e?.message || e);
      return false;
    }
  }, [mt5Account?.uuid]);

  const tryApi2TradeOrWebView = useCallback(async (
    signal: SignalLog,
    symbolConfig?: { lotSize: string; direction: 'BUY' | 'SELL' | 'BOTH'; numberOfTrades: string },
  ) => {
    const symbolName = (signal.asset || '').toUpperCase();
    const mt5Config = symbolConfig
      || mt5Symbols.find(s => s.symbol.toUpperCase() === symbolName);
    const isMT5 = !!mt5Symbols.find(s => s.symbol.toUpperCase() === symbolName) || !!symbolConfig;

    // Route through Api2Trade only when we have a connected MT5 session and the
    // signal targets an MT5-platform symbol. Everything else (MT4, legacy, no
    // uuid) keeps the existing WebView behavior.
    if (mt5Account?.uuid && isMT5 && mt5Config) {
      const ok = await executeViaApi2Trade(signal, mt5Config);
      if (ok) {
        console.log('[Api2Trade] Signal executed via API — no WebView needed');
        return;
      }
      console.warn('[Api2Trade] API trade failed — falling back to WebView');
    }

    // Existing WebView path (unchanged behavior for MT4 / no-uuid / fallback).
    setTradingSignal(signal);
    setShowTradingWebView(true);
  }, [mt5Account?.uuid, mt5Symbols, executeViaApi2Trade]);

  // ── Manual / scanner-driven trade ──
  // Fires N market orders for a user-entered symbol directly through the
  // connected Api2Trade MT5 session. Defaults: 0.01 lot, 1 position.
  const executeManualTrade = useCallback(async (
    params: { symbol: string; action: 'BUY' | 'SELL'; lotSize?: string; numberOfTrades?: string },
  ): Promise<{ ok: boolean; placed: number; error?: string }> => {
    // Use the broker's EXACT symbol (e.g. "XAUUSD.mic") — do NOT uppercase,
    // the broker's symbols are case-sensitive and OrderSend silently fails otherwise.
    const symbol = (params.symbol || '').trim();
    if (!symbol) return { ok: false, placed: 0, error: 'Enter a symbol to trade.' };
    if (!mt5Account?.uuid) return { ok: false, placed: 0, error: 'Connect an MT5 account first (MetaTrader tab).' };
    if (params.action !== 'BUY' && params.action !== 'SELL') {
      return { ok: false, placed: 0, error: 'No clear trade direction from this scan.' };
    }

    const volume = parseFloat(String(params.lotSize ?? '').replace(',', '.')) || 0.01;
    const count = Math.max(1, parseInt(params.numberOfTrades ?? '', 10) || 1);
    const operation: 'Buy' | 'Sell' = params.action === 'BUY' ? 'Buy' : 'Sell';

    console.log(`[Api2Trade] Manual: firing ${count}x ${operation} ${symbol} @ ${volume} lots`);
    let placed = 0;
    let lastErr: string | undefined;
    try {
      for (let i = 0; i < count; i++) {
        const order: any = await apiService.sendMT5Trade({ id: mt5Account.uuid, action: 'open', symbol, operation, volume, comment: robotName() });
        // A real fill returns a positive ticket. Anything else = broker rejected it
        // (bad symbol, market closed, no margin) — surface it instead of faking success.
        if (order && typeof order.ticket === 'number' && order.ticket > 0) {
          placed += 1;
          console.log(`[Api2Trade] Order ${placed}/${count} filled — ticket ${order.ticket} (${symbol})`);
        } else {
          lastErr = order?.error || order?.message || `Broker rejected ${symbol} (no ticket returned). Check the exact symbol name and that the market is open.`;
          console.warn('[Api2Trade] OrderSend returned no ticket:', order);
          break; // stop hammering if the broker is rejecting
        }
      }
      if (placed === 0) return { ok: false, placed, error: lastErr || 'No orders were placed.' };
      return { ok: true, placed, error: lastErr };
    } catch (e: any) {
      console.error('[Api2Trade] Manual trade failed:', e?.message || e);
      return { ok: placed > 0, placed, error: e?.message || 'Trade request failed.' };
    }
  }, [mt5Account?.uuid]);

  // ── TEST FLIGHT (Api2Trade, SERVER-SIDE) ──
  // The open→hold 10m→close & reverse loop runs on the BACKEND, so it keeps
  // trading even when the iOS app is backgrounded or fully closed. The app just
  // starts/stops it and polls status to reflect what the server is doing.
  const [testFlightStatus, setTestFlightStatus] = useState<string | null>(null);
  const [isTestFlightRunning, setIsTestFlightRunning] = useState<boolean>(false);
  const testFlightPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // true running, false not running, null no answer (network): callers must not treat null as stopped.
  const refreshTestFlight = useCallback(async (): Promise<boolean | null> => {
    const uuid = mt5Account?.uuid;
    if (!uuid) return false;
    try {
      const st: any = await apiService.getTestFlightStatus(uuid);
      if (st?.running) {
        setIsTestFlightRunning(true);
        setTestFlightStatus(st.status || `${String(st.dir || '').toUpperCase()} ${st.symbol} x${st.openTickets} open`);
        return true;
      }
      setIsTestFlightRunning(false);
      setTestFlightStatus(null);
      return false;
    } catch { return null; }
  }, [mt5Account?.uuid]);

  const ensureTestFlightPolling = useCallback(() => {
    if (testFlightPollRef.current) return;
    testFlightPollRef.current = setInterval(async () => {
      const running = await refreshTestFlight();
      if (!running && testFlightPollRef.current) { clearInterval(testFlightPollRef.current); testFlightPollRef.current = null; }
    }, 5000);
  }, [refreshTestFlight]);

  const stopTestFlight = useCallback(async () => {
    const uuid = mt5Account?.uuid;
    if (testFlightPollRef.current) { clearInterval(testFlightPollRef.current); testFlightPollRef.current = null; }
    setIsTestFlightRunning(false);
    setTestFlightStatus(null);
    if (uuid) {
      try { await apiService.stopTestFlight(uuid); console.log('[TestFlight] stop requested (server)'); }
      catch (e: any) { console.error('[TestFlight] stop error:', e?.message || e); }
    }
  }, [mt5Account?.uuid]);

  const startTestFlight = useCallback((override?: { symbols: string[]; lotSize: string; numberOfTrades: string }): boolean => {
    const uuid = mt5Account?.uuid;
    // Prefer an explicit config (quick-config popup), else the MOST-RECENTLY
    // activated MT5 symbol + its SAVED lot/number-of-trades.
    const fallback = [...mt5SymbolsRef.current].sort((x, y) => {
      const tx = x.activatedAt instanceof Date ? x.activatedAt.getTime() : new Date(x.activatedAt as unknown as string).getTime();
      const ty = y.activatedAt instanceof Date ? y.activatedAt.getTime() : new Date(y.activatedAt as unknown as string).getTime();
      return (ty || 0) - (tx || 0);
    })[0];
    const cfg = override ?? (fallback ? { symbols: [fallback.symbol], lotSize: fallback.lotSize, numberOfTrades: fallback.numberOfTrades } : undefined);
    if (!uuid || !cfg) return false;
    // Casing is preserved exactly — XAUUSD.mic must stay XAUUSD.mic.
    const symbols = (cfg.symbols || []).map((x) => String(x).trim()).filter(Boolean);
    if (symbols.length === 0) return false;
    // Locale keyboards enter 0,10 — parseFloat("0,10") is 0, which silently
    // falls below the broker minimum and the order is rejected as "no trade".
    const volume = parseFloat(String(cfg.lotSize ?? '0.01').replace(',', '.')) || 0.01;
    const count = Math.max(1, parseInt(cfg.numberOfTrades ?? '1', 10) || 1);
    const label = symbols.length > 1 ? `${symbols.length} symbols` : symbols[0];
    console.log(`[TestFlight] Starting SERVER loop — ${label} x${count} @ ${volume}, reverse every 10m`);
    setIsTestFlightRunning(true);
    setTestFlightStatus(`Starting ${label} x${count} @ ${volume}…`);
    apiService.startTestFlight(uuid, { symbols, volume, count, intervalMinutes: 10, comment: robotName() })
      .then(() => { refreshTestFlight(); ensureTestFlightPolling(); })
      .catch((e: any) => { setTestFlightStatus(`Start failed: ${e?.message || e}`); setIsTestFlightRunning(false); });
    return true;
  }, [mt5Account?.uuid, refreshTestFlight, ensureTestFlightPolling]);

  // Restore on app open: if the server already has a flight running, reflect it
  // (close & reopen the app → the loop is still going on the backend). If the
  // server says it is NOT running, the Trade button must not keep saying STOP
  // from a stale saved flag (28 Oct 2026, as TradePort syncs to its server).
  useEffect(() => {
    if (mt5Account?.uuid) {
      refreshTestFlight().then((running) => {
        if (running) { ensureTestFlightPolling(); return; }
        if (running === null) return; // no answer: leave things as they are
        setIsBotActive((was) => {
          if (was) AsyncStorage.setItem('isBotActive', JSON.stringify(false)).catch(() => {});
          return false;
        });
      });
    }
  }, [mt5Account?.uuid, refreshTestFlight, ensureTestFlightPolling]);

  // Quick-config from the Start popup: save the symbol config AND start immediately.
  // Passes the config straight to startTestFlight to avoid a stale-ref race.
  const configureAndStart = useCallback(async (config: { symbols: string[]; lotSize: string; numberOfTrades: string; direction?: string }) => {
    if (!mt5Account?.uuid) { Alert.alert('Connect MT5 first', 'Connect an MT5 account before starting.'); return; }
    const symbols = (config.symbols || []).map((s) => String(s).trim()).filter(Boolean);
    if (symbols.length === 0) return;
    // A run owns its selection: replace whatever was armed before, so the next
    // start begins from an empty picker rather than inheriting the last one.
    try { (mt5SymbolsRef.current || []).forEach((m) => { try { deactivateMT5Symbol(m.symbol); } catch {} }); } catch {}
    symbols.forEach((symbol) => {
      activateMT5Symbol({ symbol, lotSize: config.lotSize, numberOfTrades: config.numberOfTrades, direction: 'BOTH' } as any);
    });
    setIsBotActive(true);
    try { await AsyncStorage.setItem('isBotActive', JSON.stringify(true)); } catch {}
    startTestFlight({ symbols, lotSize: config.lotSize, numberOfTrades: config.numberOfTrades });
  }, [mt5Account?.uuid, activateMT5Symbol, deactivateMT5Symbol, startTestFlight]);

  const setBotActive = useCallback(async (active: boolean) => {
    console.log('setBotActive called with:', active);

    // ── Api2Trade TEST-FLIGHT mode ──
    // When an MT5 session is connected, Start runs the open→30s→close&reverse
    // loop on the activated symbol instead of WebView signal polling.
    if (mt5Account?.uuid) {
      if (active) {
        if (mt5SymbolsRef.current.length === 0) {
          Alert.alert('Set a symbol first', 'Open Quotes, tap a symbol to activate it, then press Start to run the test flight.');
          return;
        }
        setIsBotActive(true);
        try { await AsyncStorage.setItem('isBotActive', JSON.stringify(true)); } catch {}
        startTestFlight();
      } else {
        setIsBotActive(false);
        try { await AsyncStorage.setItem('isBotActive', JSON.stringify(false)); } catch {}
        await stopTestFlight();
      }
      return;
    }

    // If activating on Android, request overlay permission
    if (active && Platform.OS === 'android') {
      const hasPermission = await requestOverlayPermission();
      if (!hasPermission) {
        console.log('Overlay permission denied, not activating bot');
        return;
      }
    }

    try {
      setIsBotActive(active);
      await AsyncStorage.setItem('isBotActive', JSON.stringify(active));
      console.log('Bot active state saved:', active);

      if (active) {
        // Start database signals polling when bot is activated
        const primaryEA = Array.isArray(eas) && eas.length > 0 ? eas[0] : null;
        if (primaryEA && primaryEA.phoneSecretKey) {
          console.log('Starting EMC signals polling for EA:', primaryEA.licenseKey);

          const onDatabaseSignalFound = (signal: DatabaseSignal) => {
            console.log('🎯 Database signal found:', signal);
            setDatabaseSignal(signal);
            // Add database signal to existing signals monitoring system
            const signalLog: SignalLog = {
              id: signal.id,
              asset: signal.asset,
              action: signal.action,
              price: signal.price,
              tp: signal.tp,
              sl: signal.sl,
              time: signal.time,
              type: 'DATABASE_SIGNAL',
              source: 'database',
              latestupdate: signal.latestupdate
            };

            console.log('🎯 Converted to SignalLog:', signalLog);

            // Add to signal logs
            setSignalLogs(prev => {
              const newLogs = [...prev, signalLog];
              console.log('🎯 Updated signal logs:', newLogs);
              return newLogs;
            });

            // Update new signal for dynamic island
            console.log('🎯 Setting new signal for dynamic island:', signalLog);
            setNewSignal(signalLog);

            // ===== TRIGGER TRADING — check if signal is for an active symbol =====
            const symbolName = signal.asset;
            const isActiveInLegacy = activeSymbolsRef.current.some(s => s.symbol === symbolName);
            const isActiveInMT4 = mt4SymbolsRef.current.some(s => s.symbol === symbolName);
            const isActiveInMT5 = mt5SymbolsRef.current.some(s => s.symbol === symbolName);

            console.log('🎯 Database signal — checking active symbols:', {
              symbolName,
              isActiveInLegacy,
              isActiveInMT4,
              isActiveInMT5,
              activeSymbols: activeSymbolsRef.current.map(s => s.symbol),
              mt4Symbols: mt4SymbolsRef.current.map(s => s.symbol),
              mt5Symbols: mt5SymbolsRef.current.map(s => s.symbol)
            });

            if (isActiveInLegacy || isActiveInMT4 || isActiveInMT5) {
              console.log('✅ Database signal — TRIGGERING TRADE:', symbolName, signal.action);
              // MT5 signals with an Api2Trade session route through the API;
              // MT4 / legacy / no-uuid fall back to the existing WebView path.
              tryApi2TradeOrWebView(signalLog);
            } else {
              console.log('⚠️ Database signal received but symbol not in active list:', symbolName);
            }
          };

          const onDatabaseError = (error: string) => {
            console.error('Database signals polling error:', error);
          };

          databaseSignalsPollingService.startPolling(
            primaryEA.phoneSecretKey,
            onDatabaseSignalFound,
            onDatabaseError
          );
          setIsDatabaseSignalsPolling(true);

          // ── Start MQTT signals (parallel real-time channel) ──
          mqttSignalsService.start([], {
            onSignalFound: onDatabaseSignalFound,
            onError: (err) => console.error('[MQTT] Error:', err),
            onConnected: () => console.log('[MQTT] Connected — listening for signals'),
            onDisconnected: () => console.log('[MQTT] Disconnected'),
          });
        } else {
          console.log('No primary EA with phone_secret_key found for EMC signals polling');
        }
      } else {
        // Clear signal logs and stop database signals polling when stopping the bot
        console.log('Bot stopped - clearing signal logs and stopping database signals polling');
        signalsMonitor.clearSignalLogs();
        databaseSignalsPollingService.stopPolling();
        mqttSignalsService.stop();
        setSignalLogs([]);
        setNewSignal(null);
        setDatabaseSignal(null);
        setIsDatabaseSignalsPolling(false);
      }
    } catch (error) {
      console.error('Error saving bot active state:', error);
      // Revert state on error
      setIsBotActive(!active);
    }
  }, [requestOverlayPermission, eas, tryApi2TradeOrWebView, mt5Account?.uuid, startTestFlight, stopTestFlight]);

  const startSignalsMonitoring = useCallback((phoneSecret: string) => {
    console.log('Starting signals monitoring with phone secret:', phoneSecret);

    const onSignalReceived = (signal: SignalLog) => {
      console.log('Signal received in app provider:', signal);
      setSignalLogs(currentLogs => {
        const newLogs = [signal, ...currentLogs];
        // Keep only last 50 signals in state for performance
        return newLogs.slice(0, 50);
      });

      // Set as new signal for dynamic island notification
      setNewSignal(signal);

      // Check if this signal is for an active symbol and should trigger trading
      const symbolName = signal.asset;
      const isActiveInLegacy = activeSymbols.some(s => s.symbol === symbolName);
      const isActiveInMT4 = mt4Symbols.some(s => s.symbol === symbolName);
      const isActiveInMT5 = mt5Symbols.some(s => s.symbol === symbolName);

      console.log('Signal received - checking if active:', {
        symbolName,
        isActiveInLegacy,
        isActiveInMT4,
        isActiveInMT5,
        activeSymbols: activeSymbols.map(s => s.symbol),
        mt4Symbols: mt4Symbols.map(s => s.symbol),
        mt5Symbols: mt5Symbols.map(s => s.symbol)
      });

      if (isActiveInLegacy || isActiveInMT4 || isActiveInMT5) {
        console.log('✅ Signal is for active symbol, triggering trade:', symbolName);
        // MT5 signals with an Api2Trade session route through the API;
        // MT4 / legacy / no-uuid fall back to the existing WebView path.
        tryApi2TradeOrWebView(signal);
      } else {
        console.log('❌ Signal ignored - not for active symbol:', symbolName);
      }
    };

    const onError = (error: string) => {
      console.error('Signals monitoring error:', error);
    };

    signalsMonitor.startMonitoring(phoneSecret, onSignalReceived, onError);
    setIsSignalsMonitoring(true);
  }, [activeSymbols, mt4Symbols, mt5Symbols, tryApi2TradeOrWebView]);

  const stopSignalsMonitoring = useCallback(() => {
    console.log('Stopping signals monitoring');
    signalsMonitor.stopMonitoring();
    setIsSignalsMonitoring(false);
  }, []);

  const clearSignalLogs = useCallback(() => {
    console.log('Clearing signal logs');
    signalsMonitor.clearSignalLogs();
    setSignalLogs([]);
  }, []);

  const dismissNewSignal = useCallback(() => {
    console.log('Dismissing new signal notification');
    setNewSignal(null);
  }, []);

  const setTradingSignalCallback = useCallback((signal: SignalLog | null) => {
    setTradingSignal(signal);
  }, []);

  const setShowTradingWebViewCallback = useCallback((show: boolean) => {
    setShowTradingWebView(show);
    if (!show) {
      // Clear trading signal when closing WebView
      setTradingSignal(null);
    }
  }, []);

  // Initialize signals monitoring state on mount
  useEffect(() => {
    setIsSignalsMonitoring(signalsMonitor.isRunning());
    setSignalLogs(signalsMonitor.getSignalLogs());
  }, []);

  // Auto-start/stop signals monitoring based on EA status and bot active state
  useEffect(() => {
    const connectedEAWithSecret = eas.find(ea =>
      ea.status === 'connected' && ea.phoneSecretKey
    );

    console.log('Signals monitoring effect triggered:', {
      isBotActive,
      hasConnectedEA: !!connectedEAWithSecret,
      phoneSecretKey: connectedEAWithSecret?.phoneSecretKey ? 'present' : 'missing',
      isCurrentlyMonitoring: signalsMonitor.isRunning()
    });

    if (isBotActive && connectedEAWithSecret && connectedEAWithSecret.phoneSecretKey) {
      // Start monitoring if bot is active and we have a connected EA with phone secret
      if (!signalsMonitor.isRunning()) {
        console.log('Auto-starting signals monitoring for EA:', connectedEAWithSecret.name);
        startSignalsMonitoring(connectedEAWithSecret.phoneSecretKey);
      } else {
        console.log('Signals monitoring already running, continuing...');
      }
    } else {
      // Stop monitoring if bot is not active or no connected EA with phone secret
      if (signalsMonitor.isRunning()) {
        console.log('Auto-stopping signals monitoring - bot inactive or no connected EA');
        stopSignalsMonitoring();
      }
    }
  }, [eas, isBotActive, startSignalsMonitoring, stopSignalsMonitoring]);



  const setHeroHidden = useCallback(async (hidden: boolean) => {
    setHeroHiddenState(hidden);
    try { await AsyncStorage.setItem('heroHidden', JSON.stringify(hidden)); } catch (e) { console.error('Error saving heroHidden:', e); }
  }, []);

  return useMemo(() => ({
    user,
    eas,
    mtAccount,
    mt4Account,
    mt5Account,
    isFirstTime,
    activeSymbols,
    mt4Symbols,
    mt5Symbols,
    isBotActive,
    signalLogs,
    isSignalsMonitoring,
    newSignal,
    tradingSignal,
    showTradingWebView,
    databaseSignal,
    isDatabaseSignalsPolling,
    setUser,
    addEA,
    removeEA,
    setActiveEA,
    setMTAccount,
    setMT4Account,
    setMT5Account,
    clearMT5Account,
    ensureMT5Connected,
    executeManualTrade,
    isTestFlightRunning,
    testFlightStatus,
    configureAndStart,
    stopTestFlight,
    setIsFirstTime,
    activateSymbol,
    activateMT4Symbol,
    activateMT5Symbol,
    deactivateSymbol,
    deactivateMT4Symbol,
    deactivateMT5Symbol,
    setBotActive,
    requestOverlayPermission,
    startSignalsMonitoring,
    stopSignalsMonitoring,
    clearSignalLogs,
    dismissNewSignal,
    setTradingSignal: setTradingSignalCallback,
    setShowTradingWebView: setShowTradingWebViewCallback,
    heroHidden,
    setHeroHidden,
    isHydrated,
  }), [isHydrated, user, eas, mtAccount, mt4Account, mt5Account, isFirstTime, activeSymbols, mt4Symbols, mt5Symbols, isBotActive, signalLogs, isSignalsMonitoring, newSignal, tradingSignal, showTradingWebView, databaseSignal, isDatabaseSignalsPolling, setUser, addEA, removeEA, setActiveEA, setMTAccount, setMT4Account, setMT5Account, clearMT5Account, ensureMT5Connected, executeManualTrade, isTestFlightRunning, testFlightStatus, configureAndStart, stopTestFlight, setIsFirstTime, activateSymbol, activateMT4Symbol, activateMT5Symbol, deactivateSymbol, deactivateMT4Symbol, deactivateMT5Symbol, setBotActive, requestOverlayPermission, startSignalsMonitoring, stopSignalsMonitoring, clearSignalLogs, dismissNewSignal, setTradingSignalCallback, setShowTradingWebViewCallback, heroHidden, setHeroHidden]);
});