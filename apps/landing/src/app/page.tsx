import { Suspense } from 'react';
import Header from '@/components/Header';
import HeroSection from '@/components/HeroSection';
import PersonaSection from '@/components/PersonaSection';
import ParadigmSection from '@/components/ParadigmSection';
import ArchitectureSection from '@/components/ArchitectureSection';
import HighlightsSection from '@/components/HighlightsSection';
import JourneySection from '@/components/JourneySection';
import AssuranceSection from '@/components/AssuranceSection';
import CtaSection from '@/components/CtaSection';
import Footer from '@/components/Footer';
import MobileCtaBar from '@/components/MobileCtaBar';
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
        <PersonaSection />
        <ParadigmSection />
        <ArchitectureSection />
        <HighlightsSection />
        <JourneySection />
        <AssuranceSection />
        <CtaSection />
      </main>
      <Footer />
      <MobileCtaBar />
    </>
  );
}
