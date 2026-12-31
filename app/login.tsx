import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, SafeAreaView, Alert, ActivityIndicator, Image, Linking, Platform, KeyboardAvoidingView, ScrollView, Animated, Dimensions } from 'react-native';
import { router } from 'expo-router';
// Networking disabled: avoid external browser/payment flows
import { useApp } from '@/providers/app-provider';
import { useTheme } from '@/providers/theme-provider';
import { apiService, SIGNED_OUT_REASON_KEY } from '@/services/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Paywall } from '@/components/paywall';
import { AbyssLogin } from '@/components/abyss-login';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export default function LoginScreen() {
  const [mentorId, setMentorId] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isPaymentProcessing, setIsPaymentProcessing] = useState<boolean>(false);
  const [modalVisible, setModalVisible] = useState<boolean>(false);
  const [modalTitle, setModalTitle] = useState<string>('');
  const [modalMessage, setModalMessage] = useState<string>('');
  const [paymentVisible, setPaymentVisible] = useState<boolean>(false);
  // In-app paywall (components/paywall.tsx). "I've paid, continue" re-checks;
  // a re-check that still finds no payment says so on the paywall.
  const [paywallNotice, setPaywallNotice] = useState<string>('');
  const recheckRef = useRef(false);
  const { setUser, user, eas } = useApp();
  const { theme, glassMode } = useTheme();
  const a = theme.accentRgb;
  const ac = theme.accent;

  // Animations
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(30)).current;
  const logoScale = useRef(new Animated.Value(0.8)).current;
  const glowAnim = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      Animated.spring(slideAnim, { toValue: 0, tension: 60, friction: 12, useNativeDriver: true }),
      Animated.spring(logoScale, { toValue: 1, tension: 50, friction: 8, useNativeDriver: true }),
    ]).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, { toValue: 0.6, duration: 2000, useNativeDriver: true }),
        Animated.timing(glowAnim, { toValue: 0.3, duration: 2000, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  // Navigation guard
  useEffect(() => {
    if (user) {
      if (eas.length === 0) {
        console.log('Login screen: User authenticated, redirecting to license');
        router.replace('/license');
      } else {
        console.log('Login screen: User fully authenticated, redirecting to home');
        router.replace('/(tabs)');
      }
    }
  }, [user, eas.length]);

  // Signed out by the server on the last open (see app-provider): say why once,
  // so nobody thinks the app simply lost them.
  useEffect(() => {
    AsyncStorage.getItem(SIGNED_OUT_REASON_KEY).then((reason) => {
      if (!reason) return;
      AsyncStorage.removeItem(SIGNED_OUT_REASON_KEY).catch(() => {});
      if (reason === 'signed_in_elsewhere') {
        setModalTitle('Signed in on another device');
        setModalMessage('Your account was signed in on another device, so this one was signed out. Sign in again to use it here.');
      } else {
        setModalTitle('Your access has ended');
        setModalMessage('We could not find an active subscription for this account. Tap Reactivate your account to continue.');
      }
      setModalVisible(true);
    }).catch(() => {});
  }, []);

  const handleProceed = async () => {
    // Modal, not Alert.alert (a no-op on the web app, so these said nothing).
    if (!mentorId.trim() || !email.trim()) {
      setModalTitle('Missing details');
      setModalMessage('Please fill in all fields.');
      setModalVisible(true);
      return;
    }

    // NFKC turns a full-width ＠ (some keyboards) into a plain @.
    if (!email.normalize('NFKC').includes('@')) {
      setModalTitle('Check your email');
      setModalMessage('Please enter a valid email address.');
      setModalVisible(true);
      return;
    }

    setIsLoading(true);

    try {
      const trimmedEmail = email.normalize('NFKC').trim();
      const trimmedMentor = mentorId.trim();
      const account = await apiService.authenticate({ email: trimmedEmail, mentor: trimmedMentor });

      if (account.status === 'not_found' || !account.paid) {
        setPaywallNotice(recheckRef.current
          ? "We haven't received your payment yet. If you just paid, give it a minute and tap \"I've paid, continue\" again."
          : '');
        recheckRef.current = false;
        setPaymentVisible(true);
        return;
      }

      if ((account as any).invalidMentor === 1) {
        setModalTitle('Invalid Mentor ID');
        setModalMessage('The Mentor ID does not match our records for this email.');
        setModalVisible(true);
        return;
      }

      if (account.used) {
        setModalTitle('Email Already Used');
        setModalMessage('This email has already been used on a device. Please contact support if you need assistance.');
        setModalVisible(true);
        return;
      }

      // No more locking the email to this browser: the server gave this
      // sign-in a session and any older device is signed out on its next open.
      setUser({ mentorId: trimmedMentor, email: account.email });
      router.replace('/license');
    } catch (error) {
      console.error('Login error:', error);
      // A failed check is never treated as "not paid": say so and let them retry.
      const msg = "We couldn't check your account right now. Please try again in a moment.";
      recheckRef.current = false;
      if (paymentVisible) {
        setPaywallNotice(msg);
      } else {
        setModalTitle("Couldn't check your account");
        setModalMessage(msg);
        setModalVisible(true);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handlePaymentFlow = async () => {
    setIsPaymentProcessing(false);
    Alert.alert('Offline mode', 'Payments are disabled. Continuing locally.');
  };

  // Unpaid: the paywall takes the whole screen (no framed shop page).
  if (paymentVisible) {
    return (
      <Paywall
        email={email.normalize('NFKC').trim()}
        accent={ac}
        accentRgb={a}
        notice={paywallNotice}
        checking={isLoading}
        onBack={() => { setPaymentVisible(false); setPaywallNotice(''); }}
        onContinue={() => { recheckRef.current = true; handleProceed(); }}
      />
    );
  }

  if (glassMode === 'abyss') {
    return (
      <AbyssLogin
        mentorId={mentorId}
        setMentorId={setMentorId}
        email={email}
        setEmail={setEmail}
        isLoading={isLoading}
        isPaymentProcessing={isPaymentProcessing}
        onProceed={handleProceed}
        modal={{ visible: modalVisible, title: modalTitle, message: modalMessage }}
        onDismissModal={() => setModalVisible(false)}
        onReactivate={() => { setModalVisible(false); setPaywallNotice(''); setPaymentVisible(true); }}
        onReactivateLink={() => {
          if (!email.normalize('NFKC').includes('@')) {
            setModalTitle('Enter your email');
            setModalMessage('Type the email you paid with above, then tap Reactivate your account.');
            setModalVisible(true);
            return;
          }
          setPaywallNotice('');
          setPaymentVisible(true);
        }}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Ambient gradient orbs */}
      <Animated.View style={[styles.orbTop, { opacity: glowAnim, backgroundColor: 'rgba(' + a + ', 0.12)' }]} />
      <Animated.View style={[styles.orbBottom, { opacity: glowAnim, backgroundColor: 'rgba(' + a + ', 0.08)' }]} />

      <KeyboardAvoidingView
        style={styles.keyboardAvoidingView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={[styles.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
            {/* Logo */}
            <Animated.View style={[styles.logoContainer, { transform: [{ scale: logoScale }] }]}>
              <View style={[styles.iconGlow, { backgroundColor: 'rgba(' + a + ', 0.08)', shadowColor: ac }]}>
                <Image
                  source={require('@/assets/images/icon.png')}
                  style={styles.appIcon}
                  resizeMode="contain"
                />
              </View>
              <Text style={styles.appName}>EA Mobile Connect</Text>
              <Text style={styles.tagline}>Algorithmic Trading Platform</Text>
            </Animated.View>

            {/* Glass Login Card */}
            <View style={styles.glassCard}>
              <Text style={styles.welcomeText}>Welcome Back</Text>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>MENTOR ID</Text>
                <View style={styles.inputWrapper}>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter your mentor ID"
                    placeholderTextColor="rgba(255, 255, 255, 0.3)"
                    value={mentorId}
                    onChangeText={setMentorId}
                    autoCapitalize="none"
                  />
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>EMAIL</Text>
                <View style={styles.inputWrapper}>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter your email"
                    placeholderTextColor="rgba(255, 255, 255, 0.3)"
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.proceedButton, (isLoading || isPaymentProcessing) && styles.proceedButtonDisabled, { backgroundColor: 'rgba(' + a + ', 0.85)', shadowColor: ac }]}
                onPress={handleProceed}
                disabled={isLoading || isPaymentProcessing}
                activeOpacity={0.8}
              >
                {isLoading ? (
                  <View style={styles.loadingContainer}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.proceedButtonText}>Verifying...</Text>
                  </View>
                ) : isPaymentProcessing ? (
                  <View style={styles.loadingContainer}>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.proceedButtonText}>Processing...</Text>
                  </View>
                ) : (
                  <Text style={styles.proceedButtonText}>Continue</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Reactivation right under the form, as on TradePort: before this it
                was only reachable from inside the "Email Already Used" error. */}
            <View style={styles.reactivateRow}>
              <Text style={styles.reactivateText}>Access expired?</Text>
              <TouchableOpacity
                onPress={() => {
                  if (!email.normalize('NFKC').includes('@')) {
                    setModalTitle('Enter your email');
                    setModalMessage('Type the email you paid with above, then tap Reactivate your account.');
                    setModalVisible(true);
                    return;
                  }
                  setPaywallNotice('');
                  setPaymentVisible(true);
                }}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                testID="reactivate-link"
              >
                <Text style={[styles.reactivateLink, { color: ac }]}>Reactivate your account</Text>
              </TouchableOpacity>
            </View>

            {/* EA Mobile Connect's own terms and privacy pages (in-app layout). */}
            <View style={styles.legalRow}>
              <TouchableOpacity onPress={() => Linking.openURL('https://eamobileconnect.com/admin/info/about/terms.php').catch(() => {})}>
                <Text style={[styles.legalLink, { color: ac }]}>Terms & Conditions</Text>
              </TouchableOpacity>
              <Text style={styles.legalDot}>·</Text>
              <TouchableOpacity onPress={() => Linking.openURL('https://eamobileconnect.com/admin/info/about/privacy.php').catch(() => {})}>
                <Text style={[styles.legalLink, { color: ac }]}>Privacy Policy</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.footer}>Powered by EA Mobile Connect</Text>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Alert Modal */}
      {modalVisible && (
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIconRow}>
              <View style={[styles.modalIconCircle, { backgroundColor: 'rgba(' + a + ', 0.15)', borderColor: 'rgba(' + a + ', 0.3)' }]}>
                <Text style={[styles.modalIconText, { color: ac }]}>!</Text>
              </View>
            </View>
            <Text style={styles.modalTitle}>{modalTitle}</Text>
            <Text style={styles.modalMessage}>{modalMessage}</Text>
            <TouchableOpacity
              style={styles.modalButton}
              onPress={() => setModalVisible(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.modalButtonText}>Dismiss</Text>
            </TouchableOpacity>
            {modalTitle === 'Email Already Used' && (
              <TouchableOpacity
                style={[styles.reactivateButton, { backgroundColor: 'rgba(' + a + ', 0.85)', shadowColor: ac }]}
                onPress={() => {
                  setModalVisible(false);
                  setPaywallNotice('');
                  setPaymentVisible(true);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.reactivateButtonText}>Reactivate Account</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}


    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#050505',
  },
  orbTop: {
    position: 'absolute',
    top: -SCREEN_HEIGHT * 0.15,
    right: -SCREEN_WIDTH * 0.2,
    width: SCREEN_WIDTH * 0.8,
    height: SCREEN_WIDTH * 0.8,
    borderRadius: SCREEN_WIDTH * 0.4,
    backgroundColor: 'rgba(139, 92, 246, 0.12)',
    ...(Platform.OS === 'web' && { filter: 'blur(80px)' }),
  },
  orbBottom: {
    position: 'absolute',
    bottom: -SCREEN_HEIGHT * 0.1,
    left: -SCREEN_WIDTH * 0.3,
    width: SCREEN_WIDTH * 0.7,
    height: SCREEN_WIDTH * 0.7,
    borderRadius: SCREEN_WIDTH * 0.35,
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    ...(Platform.OS === 'web' && { filter: 'blur(100px)' }),
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  logoContainer: {
    alignItems: 'center',
    marginBottom: 40,
  },
  iconGlow: {
    padding: 4,
    borderRadius: 24,
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 20,
    elevation: 10,
  },
  appIcon: {
    width: 72,
    height: 72,
    borderRadius: 20,
  },
  appName: {
    fontSize: 26,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 16,
    letterSpacing: 1.5,
  },
  tagline: {
    fontSize: 13,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.4)',
    marginTop: 6,
    letterSpacing: 0.8,
  },
  glassCard: {
    width: '100%',
    maxWidth: 360,
    padding: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 12,
    ...(Platform.OS === 'web' && {
      backdropFilter: 'blur(40px)',
      WebkitBackdropFilter: 'blur(40px)',
    }),
  },
  welcomeText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 28,
    letterSpacing: 0.3,
  },
  inputGroup: {
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.5)',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  inputWrapper: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  input: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  proceedButton: {
    marginTop: 8,
    borderRadius: 14,
    paddingVertical: 16,
    backgroundColor: 'rgba(139, 92, 246, 0.85)',
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 8,
  },
  proceedButtonDisabled: {
    opacity: 0.5,
  },
  proceedButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    letterSpacing: 0.5,
    marginLeft: 8,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reactivateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20 },
  reactivateText: { fontSize: 13, color: 'rgba(255, 255, 255, 0.6)' },
  reactivateLink: { fontSize: 13, fontWeight: '700' },
  legalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 24 },
  legalLink: { fontSize: 12, textDecorationLine: 'underline' },
  legalDot: { fontSize: 12, color: 'rgba(255, 255, 255, 0.3)' },
  footer: {
    marginTop: 16,
    fontSize: 11,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.2)',
    letterSpacing: 0.5,
  },
  modalOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    padding: 28,
    backgroundColor: 'rgba(20, 20, 20, 0.85)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 32,
    elevation: 20,
    ...(Platform.OS === 'web' && {
      backdropFilter: 'blur(60px)',
      WebkitBackdropFilter: 'blur(60px)',
    }),
  },
  modalIconRow: {
    alignItems: 'center',
    marginBottom: 16,
  },
  modalIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalIconText: {
    color: '#A78BFA',
    fontSize: 20,
    fontWeight: '700',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.6)',
    marginBottom: 24,
    textAlign: 'center',
    lineHeight: 20,
  },
  modalButton: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  modalButtonText: {
    color: '#FFFFFF',
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  paymentModal: {
    maxWidth: 800,
    height: '80%',
    padding: 20,
  },
  paymentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  closeButtonText: {
    color: 'rgba(255, 255, 255, 0.6)',
    fontSize: 14,
    fontWeight: '500',
  },
  reactivateButton: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 10,
    backgroundColor: 'rgba(139, 92, 246, 0.85)',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 8,
  },
  reactivateButtonText: {
    color: '#FFFFFF',
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
});
