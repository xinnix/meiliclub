import { Suspense } from 'react';
import Header from '@/components/Header';
import HeroSection from '@/components/HeroSection';
import FormulaSection from '@/components/FormulaSection';
import ProductSection from '@/components/ProductSection';
import ParadigmsSection from '@/components/ParadigmsSection';
import MetricsSection from '@/components/MetricsSection';
import TrustSection from '@/components/TrustSection';
import CtaSection from '@/components/CtaSection';
import Footer from '@/components/Footer';
import { UtmCapture } from '@/components/UtmCapture';
import { TrackPageView } from '@/components/TrackPageView';

export default function Home() {
  return (
    <>
      <Suspense fallback={null}>
        <UtmCapture />
        <TrackPageView />
      </Suspense>
      <Header />
      <main className="w-full flex-1">
        <HeroSection />
        <FormulaSection />
        <ProductSection />
        <ParadigmsSection />
        <MetricsSection />
        <TrustSection />
        <CtaSection />
      </main>
      <Footer />
    </>
  );
}
