import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import useAuthStore from '../../store/useAuthStore';

function OAuthCallbackPage() {
  const navigate = useNavigate();
  const exchangeOAuthCode = useAuthStore((state) => state.exchangeOAuthCode);
  const handledRef = useRef(false);

  useEffect(() => {
    // Guard against React StrictMode double-invoking the effect on a one-time code
    if (handledRef.current) return;
    handledRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');

    // Immediately scrub query params from the URL and history entry
    if (window.location.search || window.location.hash) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    if (!code) {
      toast.error('OAuth login failed: missing authorization code');
      navigate('/login', { replace: true });
      return;
    }

    exchangeOAuthCode(code).then((result) => {
      if (result.success) {
        toast.success('Logged in successfully');
        navigate('/chat', { replace: true });
      } else {
        toast.error(result.error || 'OAuth login failed');
        navigate('/login', { replace: true });
      }
    });
  }, [exchangeOAuthCode, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 dark:from-dark-950 dark:to-dark-900 p-4">
      <div className="card p-8 text-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mx-auto mb-4"></div>
        <p className="text-gray-600 dark:text-gray-400">Completing sign in...</p>
      </div>
    </div>
  );
}

export default OAuthCallbackPage;
