import React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { RobotLogo } from './robot-logo';

interface CustomLoadingScreenProps {
    message?: string;
}

export function CustomLoadingScreen({ message = "Loading EA Mobile Connect..." }: CustomLoadingScreenProps) {
    return (
        <View style={styles.container}>
            <View style={styles.content}>
                <RobotLogo size={120} />
                <Text style={styles.title}>EA MOBILE CONNECT</Text>
                <Text style={styles.message}>{message}</Text>

                {/* Loading dots animation */}
                <View style={styles.loadingContainer}>
                    <View style={[styles.dot, styles.dot1]} />
                    <View style={[styles.dot, styles.dot2]} />
                    <View style={[styles.dot, styles.dot3]} />
                </View>

                <Text style={styles.subtitle}>
                    {Platform.OS === 'web' ? 'Preparing your trading environment...' : 'Initializing...'}
                </Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
    ...(Platform.OS === 'web' && {
      backgroundImage: 'linear-gradient(135deg, rgba(139, 92, 246, 0.9) 0%, rgba(139, 92, 246, 0.5) 30%, rgba(139, 92, 246, 0.1) 65%, rgba(0, 0, 0, 0.95) 90%, rgba(0, 0, 0, 1) 100%)',
    }),
  },
    content: {
        alignItems: 'center',
        paddingHorizontal: 24,
    },
    title: {
        fontSize: 28,
        fontWeight: '800',
        color: '#8B5CF6',
        marginTop: 24,
        letterSpacing: 3,
        textShadowColor: '#8B5CF6',
        textShadowOffset: { width: 0, height: 0 },
        textShadowRadius: 15,
        textAlign: 'center',
        ...(Platform.OS === 'web' && {
          filter: 'drop-shadow(0 0 10px rgba(139, 92, 246, 0.6))',
        }),
    },
    message: {
        fontSize: 16,
        color: '#CCCCCC',
        textAlign: 'center',
        marginTop: 16,
        marginBottom: 32,
    },
    loadingContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 24,
    },
    dot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#8B5CF6',
        marginHorizontal: 6,
        shadowColor: '#8B5CF6',
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.8,
        shadowRadius: 8,
    },
    dot1: {
        opacity: 0.4,
        // Animation would be handled by CSS on web or Animated API on native
    },
    dot2: {
        opacity: 0.7,
    },
    dot3: {
        opacity: 1,
    },
    subtitle: {
        fontSize: 14,
        color: '#888888',
        textAlign: 'center',
        fontStyle: 'italic',
    },
});
