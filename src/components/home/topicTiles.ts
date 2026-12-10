import { BarChart2, Cpu, Disc, GitBranch, Hash, Layers, Link2, Share2 } from "lucide-react";

// Every slug here must exist in TopicService (checked by src/test/topicTiles.test.ts),
// otherwise the tile opens "Topic Not Found" (LV2-031).
export const HOME_TOPIC_TILES = [
  { title: "Searching", icon: Layers, slug: "searching-algorithms", color: "blue" },
  { title: "Linked Lists", icon: Link2, slug: "linked-lists", color: "emerald" },
  { title: "Stacks & Queues", icon: Disc, slug: "stack-queue", color: "violet" },
  { title: "Trees", icon: GitBranch, slug: "binary-trees", color: "emerald" },
  { title: "Graphs", icon: Share2, slug: "graph-algorithms", color: "violet" },
  { title: "Dynamic Prog.", icon: Cpu, slug: "dynamic-programming", color: "rose" },
  { title: "Sorting", icon: BarChart2, slug: "sorting-algorithms", color: "amber" },
  { title: "Hashing", icon: Hash, slug: "hash-tables", color: "rose" },
] as const;
