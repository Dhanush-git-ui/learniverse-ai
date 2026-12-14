import Navbar from "@/components/layout/Navbar";
import Hero from "@/components/home/Hero";
import FeaturesSection from "@/components/home/FeaturesSection";
import DemoSection from "@/components/home/DemoSection";
import Footer from "@/components/layout/Footer";
import { TodayPlan } from "@/components/plan/TodayPlan";

const Index = () => {
  return (
    <div className="min-h-screen bg-white text-ink-900">
      <Navbar />
      <main>
        <Hero />
        <TodayPlan />
        <FeaturesSection />
        <DemoSection />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
