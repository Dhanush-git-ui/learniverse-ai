import { Award, ExternalLink, MessageSquare, Bookmark, Share2 } from 'lucide-react';

const LEETCODE_MAP: Record<string, { id: number; url: string }> = {
  "Two Sum": { id: 1, url: "https://leetcode.com/problems/two-sum/" },
  "Subarray Sum Equals K": { id: 560, url: "https://leetcode.com/problems/subarray-sum-equals-k/" },
  "Sort Binary Array": { id: 905, url: "https://leetcode.com/problems/sort-array-by-parity/" },
  "Sort an Array": { id: 912, url: "https://leetcode.com/problems/sort-an-array/" },
  "Binary Search in a Sorted Array": { id: 704, url: "https://leetcode.com/problems/binary-search/" },
  "Search in Rotated Sorted Array": { id: 33, url: "https://leetcode.com/problems/search-in-rotated-sorted-array/" },
  "Reverse Linked List": { id: 206, url: "https://leetcode.com/problems/reverse-linked-list/" },
  "Linked List Cycle": { id: 141, url: "https://leetcode.com/problems/linked-list-cycle/" },
  "Search in a Binary Search Tree": { id: 700, url: "https://leetcode.com/problems/search-in-a-binary-search-tree/" },
  "Kth Smallest Element in a BST": { id: 230, url: "https://leetcode.com/problems/kth-smallest-element-in-a-bst/" },
  "Maximum Depth of Binary Tree": { id: 104, url: "https://leetcode.com/problems/maximum-depth-of-binary-tree/" },
  "Validate Binary Search Tree": { id: 98, url: "https://leetcode.com/problems/validate-binary-search-tree/" },
  "Valid Parentheses": { id: 20, url: "https://leetcode.com/problems/valid-parentheses/" },
  "Next Greater Element I": { id: 496, url: "https://leetcode.com/problems/next-greater-element-i/" },
  "Sliding Window Maximum": { id: 239, url: "https://leetcode.com/problems/sliding-window-maximum/" },
  "Number of Islands": { id: 200, url: "https://leetcode.com/problems/number-of-islands/" },
  "Network Delay Time": { id: 743, url: "https://leetcode.com/problems/network-delay-time/" },
  "Binary Tree Level Order Traversal": { id: 102, url: "https://leetcode.com/problems/binary-tree-level-order-traversal/" },
  "Validate AVL Tree": { id: 110, url: "https://leetcode.com/problems/balanced-binary-tree/" }
};

interface WorkspaceHeaderProps {
  challenge: any;
  aiPanelOpen: boolean;
  setAiPanelOpen: (open: boolean) => void;
}

export default function WorkspaceHeader({ challenge, aiPanelOpen, setAiPanelOpen }: WorkspaceHeaderProps) {
  const leetInfo = LEETCODE_MAP[challenge?.title] || LEETCODE_MAP[challenge?.title?.trim()];

  return (
    <div className="flex flex-wrap justify-between items-center gap-3 px-5 py-3 bg-paper-card border-b border-ink-200">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="px-2 py-0.5 text-xs font-semibold font-mono bg-white text-ink-700 rounded border border-ink-200">
          #{challenge?.id || 'Code'}
        </span>
        <h2 className="font-heading text-sm font-semibold text-ink-950">{challenge?.title}</h2>

        <span className={`px-2 py-0.5 rounded text-xs font-semibold ${
          challenge?.difficulty === 'Easy'
            ? 'bg-tick-50 text-tick-800 border border-tick-200'
            : 'bg-blue-50 text-blue-800 border border-blue-200'
        }`}>
          {challenge?.difficulty || 'Medium'}
        </span>

        {leetInfo && (
          <a
            href={leetInfo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center text-xs font-medium text-blue-700 hover:text-blue-800 gap-1.5 transition-colors bg-white px-2.5 py-0.5 rounded-full border border-blue-200"
          >
            <Award className="w-3 h-3" />
            <span>LeetCode #{leetInfo.id}</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </a>
        )}
      </div>

      <div className="flex items-center gap-2 text-ink-600">
        <button type="button" aria-label="Bookmark problem" className="hover:text-ink-950 transition-colors p-1.5 rounded-md hover:bg-white border border-transparent hover:border-ink-200">
          <Bookmark className="w-4 h-4" />
        </button>
        <button type="button" aria-label="Share problem" className="hover:text-ink-950 transition-colors p-1.5 rounded-md hover:bg-white border border-transparent hover:border-ink-200">
          <Share2 className="w-4 h-4" />
        </button>
        <div className="h-4 w-px bg-ink-200" />
        <button
          type="button"
          aria-pressed={aiPanelOpen}
          onClick={() => setAiPanelOpen(!aiPanelOpen)}
          className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold transition-colors ${
            aiPanelOpen
              ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800'
              : 'bg-white text-ink-700 border-ink-300 hover:bg-blue-50 hover:text-blue-700'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>AI Coach</span>
        </button>
      </div>
    </div>
  );
}
