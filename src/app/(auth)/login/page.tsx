'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AuthError, endRemoteSession, fetchAuthProviders, login } from '@/lib/auth/client';
import { Button, Field, PasswordInput, TextInput } from '@/components/ui';
import { GoogleIcon } from '@/components/google-icon';
import { useSession } from '@/components/providers';
import { LegalLinks } from '@/components/legal-links';
import { googleFailureMessage } from '@/lib/auth/google-feedback';
import { parseReturnPath } from '@/lib/domain/return-path';
import { loginSchema, sessionResponseSchema } from '@/lib/domain/validation';
import { TurnstileChallenge } from '@/components/turnstile-challenge';

export default function LoginPage() {
  const router = useRouter();
  const { profile, loading, refreshProfile } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [challenge, setChallenge] = useState<{ enabled: boolean; siteKey: string | null } | null>(null);
  const [challengeToken, setChallengeToken] = useState<string>();
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const hasGoogleFailure = useRef(false);
  const canSubmit = !submitting && loginSchema.safeParse({ email, password }).success &&
    challenge !== null && (!challenge.enabled || Boolean(challengeToken));

  function safeReturnPath(): string {
    return parseReturnPath(new URL(window.location.href).searchParams.get('next')) ?? '/';
  }

  useEffect(() => {
    let cancelled = false;
    const url = new URL(window.location.href);
    const googleError = googleFailureMessage(url.searchParams.get('google'));
    if (googleError) {
      hasGoogleFailure.current = true;
      url.searchParams.delete('google');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    if (!loading && profile && !hasGoogleFailure.current) {
      if (url.searchParams.get('reauth') !== '1') router.replace(safeReturnPath());
      else void fetch('/api/auth/session', { cache: 'no-store' }).then(async (response) => {
        if (!response.ok) return;
        const parsed = sessionResponseSchema.safeParse(await response.json());
        if (cancelled || !parsed.success || !parsed.data.authenticated) return;
        if (parsed.data.profile.userId === profile.userId) router.replace(safeReturnPath());
        else {
          // También cubre el retorno OAuth: no dejar una cookie ajena activa.
          const revoked = await endRemoteSession().then(() => true).catch(() => false);
          if (!cancelled) setError(revoked
            ? 'La sesión pertenece a otra cuenta y fue cerrada. Inicia sesión con la cuenta de este dispositivo.'
            : 'La sesión pertenece a otra cuenta y no pudo cerrarse. Revisa la conexión y vuelve a iniciar sesión; tus datos locales se conservaron.');
        }
      }).catch(() => undefined);
    }
    void fetchAuthProviders()
      .then((providers) => {
        if (googleError) setError(googleError);
        setGoogleEnabled(providers.google);
        setChallenge(providers.turnstile ?? { enabled: false, siteKey: null });
      })
      .catch(() => {
        if (googleError) setError(googleError);
        else setError('No se pudo cargar la protección de acceso. Revisa la conexión y recarga la página.');
        setGoogleEnabled(false);
      });
    return () => { cancelled = true; };
  }, [loading, profile, router]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    try {
      const recovering = new URL(window.location.href).searchParams.get('reauth') === '1';
      await login({ email, password, turnstileToken: challengeToken }, recovering ? profile?.userId : undefined);
      await refreshProfile(); // sincroniza el contexto de sesión con IndexedDB
      router.replace(safeReturnPath());
    } catch (err) {
      setError(err instanceof AuthError ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setSubmitting(false);
      setChallengeToken(undefined);
      setChallengeAttempt(value => value + 1);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-[#F3EFEA] relative overflow-hidden tablet:items-center tablet:justify-center tablet:gap-6 tablet:bg-background tablet:px-4 tablet:py-8 tablet:landscape:grid tablet:landscape:grid-cols-[min(48vw,46rem,90dvh)_minmax(0,1fr)] tablet:landscape:grid-rows-[1fr_auto_auto_1fr] tablet:landscape:justify-items-center tablet:landscape:gap-x-0 tablet:landscape:overflow-visible tablet:landscape:p-0 tablet:portrait:gap-4 tablet:portrait:py-4">
      {/* Teléfono: mitad superior. Tablet vertical: lámina centrada. Apaisado: columna completa.
          La foto es vertical (9:16); estas proporciones conservan la composición entera. */}
      <div 
        className="absolute top-0 left-0 right-0 h-[55vh] bg-cover bg-center tablet:static tablet:order-2 tablet:aspect-[9/10] tablet:h-[34dvh] tablet:shrink-0 tablet:rounded-3xl tablet:bg-[position:50%_57%] tablet:shadow-card tablet:landscape:sticky tablet:landscape:col-start-1 tablet:landscape:row-start-1 tablet:landscape:row-end-[-1] tablet:landscape:aspect-auto tablet:landscape:h-dvh tablet:landscape:w-full tablet:landscape:self-start tablet:landscape:rounded-none tablet:landscape:shadow-none tablet:portrait:h-[clamp(12.5rem,calc(100dvh-49rem),34dvh)]" 
        style={{ backgroundImage: 'url(/login-bg.jpg)' }}
        data-testid="login-photo"
      >
        <div className="absolute inset-0 bg-gradient-to-b from-black/10 to-transparent pointer-events-none tablet:hidden" />
      </div>
      
      {/* Logo and Title overlapping the background image slightly higher */}
      <div className="relative z-10 w-full px-6 pt-12 pb-6 tablet:order-1 tablet:w-auto tablet:p-0 tablet:text-center tablet:landscape:col-start-2 tablet:landscape:row-start-2 tablet:landscape:pt-8">
        <div className="mb-2">
          <div className="mb-4 flex items-center tablet:mb-2 tablet:justify-center">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 7a2.2 2.2 0 1 1 2.2-2.2" />
              <path d="M12 7v2.5L3.6 15.3a1.6 1.6 0 0 0 .9 2.9h15a1.6 1.6 0 0 0 .9-2.9L12 9.5" />
            </svg>
          </div>
          <h1 className="font-heading text-4xl text-text-primary tracking-tight mb-1">My Closet</h1>
          <p className="text-lg text-text-secondary leading-snug">
            Tu armario digital<br className="tablet:landscape:hidden" /> siempre contigo.
          </p>
        </div>
      </div>

      {/* Bottom Sheet Card */}
      <div data-testid="login-panel" className="relative z-20 mt-auto w-full bg-surface rounded-t-[2.5rem] shadow-[0_-8px_32px_rgba(0,0,0,0.08)] px-6 pt-8 pb-10 tablet:order-3 tablet:mt-0 tablet:w-full tablet:max-w-[26rem] tablet:rounded-3xl tablet:border tablet:border-border tablet:p-8 tablet:shadow-card tablet:landscape:col-start-2 tablet:landscape:row-start-3 tablet:landscape:mb-8 tablet:landscape:w-[min(26rem,calc(100%-2rem))] tablet:landscape:py-6 tablet:portrait:p-6">
        <div className="max-w-md mx-auto">
          <form onSubmit={handleSubmit} className="space-y-5 tablet:portrait:space-y-3" noValidate>
            <div className="mb-6 tablet:portrait:mb-4">
              <h2 className="text-2xl font-semibold text-text-primary mb-1">Te damos la bienvenida</h2>
              <p className="text-sm text-text-secondary">Inicia sesión para entrar en tu armario.</p>
            </div>

            <Field label="Correo electrónico">
              <div className="relative">
                <span className="absolute inset-y-0 left-3 flex items-center text-text-muted pointer-events-none">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7l8 5 8-5M4 7v10a2 2 0 002 2h12a2 2 0 002-2V7M4 7a2 2 0 012-2h12a2 2 0 012 2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </span>
                <TextInput
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10"
                  required
                />
              </div>
            </Field>
            <Field label="Contraseña" htmlFor="login-password">
              <div className="relative">
                <span className="absolute inset-y-0 left-3 z-10 flex items-center text-text-muted pointer-events-none" aria-hidden="true" data-testid="login-password-lock">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </span>
                <PasswordInput
                  id="login-password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="!pl-10"
                  required
                />
              </div>
            </Field>
            <div className="text-right">
              <Link
                href="/forgot-password"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:text-primary-hover"
              >
                ¿Olvidaste tu contraseña?
              </Link>
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger font-medium">
                {error}
              </p>
            )}
            
            <div className="pt-2 flex flex-col gap-3">
              {challenge?.enabled && challenge.siteKey ? <TurnstileChallenge key={challengeAttempt}
                siteKey={challenge.siteKey} action="login" onToken={setChallengeToken} /> : null}
              {challenge?.enabled && !challenge.siteKey ? <p role="alert" className="text-sm text-danger">La verificación de seguridad no está configurada.</p> : null}
              <Button type="submit" size="lg" className="w-full font-medium text-[15px]" loading={submitting}
                disabled={!canSubmit}>
                Entrar
              </Button>
            </div>

            {googleEnabled && (
              <>
                <div className="relative flex items-center py-2">
                  <div className="flex-grow border-t border-border"></div>
                  <span className="mx-4 text-xs font-medium text-text-muted">O</span>
                  <div className="flex-grow border-t border-border"></div>
                </div>
                <a
                  href="/api/auth/google/start?intent=login"
                  onClick={(event) => {
                    event.preventDefault();
                    // OAuth requiere una navegación completa fuera de la aplicación.
                    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                    window.location.href =
                      `/api/auth/google/start?intent=login&returnTo=${encodeURIComponent(new URL(window.location.href).searchParams.get('reauth') === '1' ? `/login?reauth=1&next=${encodeURIComponent(safeReturnPath())}` : safeReturnPath())}`;
                  }}
                  className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full border border-[#747775] bg-white px-3 text-[15px] font-medium text-[#1F1F1F] transition-colors hover:bg-gray-50"
                >
                  <GoogleIcon />
                  <span>Iniciar sesión con Google</span>
                </a>
              </>
            )}
          </form>
          <div className="mt-2 text-center">
            <Link
              href="/demo"
              prefetch={false}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
            >
              Ver demostración
            </Link>
          </div>
          <div className="mt-6 tablet:mt-2"><LegalLinks /></div>
        </div>
      </div>
    </main>
  );
}
