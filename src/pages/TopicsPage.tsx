
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import Navbar from '@/components/Navbar';
import TopicSection from '@/components/TopicSection';
import Footer from '@/components/Footer';
import { getDSATopics } from '@/services/TopicService';

const TopicsPage = () => {
  // The query lives in the URL, so the dashboard's search (/topics?search=...) arrives already filtered.
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQuery = searchParams.get('search') ?? '';
  const setSearchQuery = (value: string) => setSearchParams(params => {
    const next = new URLSearchParams(params);
    if (value) next.set('search', value); else next.delete('search');
    return next;
  }, { replace: true });

  const dsaTopics = getDSATopics();

  const filteredDsaTopics = dsaTopics.filter(topic => 
    topic.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    topic.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900">
      <Navbar />
      
      <main className="pt-28 pb-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <header className="mb-12">
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-4">Explore Learning Topics</h1>
            <p className="text-lg text-gray-600 dark:text-gray-300 max-w-3xl">
              Browse our comprehensive collection of Data Structures & Algorithms topics, 
              each with interactive examples and step-by-step learning.
            </p>
          </header>
          
          <div className="max-w-md mx-auto mb-8">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <Input
                type="search"
                aria-label="Search topics"
                placeholder="Search topics..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 py-2 rounded-lg bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>
          
          <div className="space-y-16 animate-fade-in mt-8">
            {filteredDsaTopics.length > 0 ? (
              <TopicSection 
                title="Data Structures & Algorithms" 
                category="DSA" 
                topics={filteredDsaTopics} 
              />
            ) : (
              <div className="text-center py-16">
                <p className="text-gray-500 dark:text-gray-400">No topics found matching "{searchQuery}"</p>
                <Button 
                  variant="outline" 
                  className="mt-4"
                  onClick={() => setSearchQuery('')}
                >
                  Clear search
                </Button>
              </div>
            )}
          </div>
        </div>
      </main>
      
      <Footer />
    </div>
  );
};

export default TopicsPage;
