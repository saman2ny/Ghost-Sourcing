import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '../shared/Toast';
import { Layout } from './Layout';

const HomeMfe = lazy(() => import('../mfes/home/HomeMfe'));
const FeaturesMfe = lazy(() => import('../mfes/features/FeaturesMfe'));
const PricingMfe = lazy(() => import('../mfes/pricing/PricingMfe'));
const DevelopersMfe = lazy(() => import('../mfes/developers/DevelopersMfe'));
const RoadmapMfe = lazy(() => import('../mfes/roadmap/RoadmapMfe'));
const CareersMfe = lazy(() => import('../mfes/careers/CareersMfe'));
const EnquiryMfe = lazy(() => import('../mfes/enquiry/EnquiryMfe'));
const FaqMfe = lazy(() => import('../mfes/faq/FaqMfe'));
const RealPayMfe = lazy(() => import('../mfes/realpay/RealPayMfe'));
const SwipeMfe = lazy(() => import('../mfes/swipe/SwipeMfe'));
const TermsMfe = lazy(() => import('../mfes/legal/LegalMfe').then((m) => ({ default: m.TermsMfe })));
const PrivacyMfe = lazy(() => import('../mfes/legal/LegalMfe').then((m) => ({ default: m.PrivacyMfe })));
const SitemapMfe = lazy(() => import('../mfes/legal/LegalMfe').then((m) => ({ default: m.SitemapMfe })));
const HiringIntakeMfe = lazy(() =>
  import('../mfes/legal/HiringIntakeTakedownMfe').then((m) => ({ default: m.HiringIntakeMfe }))
);
const TakedownRequestMfe = lazy(() =>
  import('../mfes/legal/HiringIntakeTakedownMfe').then((m) => ({ default: m.TakedownRequestMfe }))
);

function ScrollHandler() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    window.scrollTo({ top: 0 });
  }, [pathname, hash]);
  return null;
}

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <ScrollHandler />
        <Layout>
        <Suspense fallback={<div style={{ padding: '64px 0', textAlign: 'center', color: 'var(--ink-muted)' }}>Loading...</div>}>
          <Routes>
            <Route path="/" element={<HomeMfe />} />
            <Route path="/index.html" element={<Navigate to="/" replace />} />
            <Route path="/features" element={<FeaturesMfe />} />
            <Route path="/features.html" element={<Navigate to="/features" replace />} />
            <Route path="/pricing" element={<PricingMfe />} />
            <Route path="/pricing.html" element={<Navigate to="/pricing" replace />} />
            <Route path="/developers" element={<DevelopersMfe />} />
            <Route path="/developers.html" element={<Navigate to="/developers" replace />} />
            <Route path="/roadmap" element={<RoadmapMfe />} />
            <Route path="/roadmap.html" element={<Navigate to="/roadmap" replace />} />
            <Route path="/careers" element={<CareersMfe />} />
            <Route path="/careers.html" element={<Navigate to="/careers" replace />} />
            <Route path="/enquiry" element={<EnquiryMfe />} />
            <Route path="/enquiry.html" element={<Navigate to="/enquiry" replace />} />
            <Route path="/faq" element={<FaqMfe />} />
            <Route path="/realpay" element={<RealPayMfe />} />
            <Route path="/realpay/:citySlug" element={<RealPayMfe />} />
            <Route path="/realpay/:citySlug/:areaSlug" element={<RealPayMfe />} />
            <Route path="/swipe" element={<SwipeMfe />} />
            <Route path="/faq.html" element={<Navigate to="/faq" replace />} />
            <Route path="/terms" element={<TermsMfe />} />
            <Route path="/terms.html" element={<Navigate to="/terms" replace />} />
            <Route path="/privacy" element={<PrivacyMfe />} />
            <Route path="/privacy.html" element={<Navigate to="/privacy" replace />} />
            <Route path="/sitemap" element={<SitemapMfe />} />
            <Route path="/sitemap.html" element={<Navigate to="/sitemap" replace />} />
            <Route path="/hiring-intake" element={<HiringIntakeMfe />} />
            <Route path="/takedown" element={<TakedownRequestMfe />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        </Layout>
      </BrowserRouter>
    </ToastProvider>
  );
}
