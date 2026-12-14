import { Topic, Question } from "@/types/topic";

// Enhanced questions based on real content from the provided PDFs
export const getDSATopics = (): Topic[] => {
  return [
    {
      id: "1",
      icon: "Binary",
      title: "Sorting Algorithms",
      description: "Learn about different sorting techniques including Bubble Sort, Insertion Sort, Selection Sort, Quick Sort, and Merge Sort.",
      slug: "sorting-algorithms",
      category: "DSA",
      questions: [
        {
          id: "sorting-algorithms-q1",
          prompt: "Explain the bubble sort algorithm and analyze its best-case and worst-case time complexity.",
          difficulty: "easy",
          solution: "Bubble sort works by repeatedly stepping through the list, comparing adjacent elements, and swapping them if they are in the wrong order. The process is repeated until no swaps are needed. Best-case time complexity is O(n) when the array is already sorted, and worst-case is O(n^2) when the array is sorted in reverse order.",
          hints: ["Think about how elements 'bubble up' to their correct positions", "Consider what happens when you iterate through an already sorted array", "Count the number of comparisons in the worst case scenario"]
        },
        {
          id: "sorting-algorithms-q2",
          prompt: "Compare and contrast insertion sort and selection sort in terms of their approach and efficiency.",
          difficulty: "easy",
          solution: "Insertion sort builds the sorted array one item at a time by iteratively taking elements from the unsorted part and inserting them into their correct position in the sorted part. Selection sort divides the array into a sorted and unsorted part, repeatedly selects the minimum element from the unsorted part, and moves it to the end of the sorted part. Both have O(n^2) worst-case time complexity, but insertion sort performs better on nearly sorted arrays with O(n) best-case.",
          hints: ["Think about how each algorithm divides the array", "Consider which algorithm minimizes the number of swaps", "What happens when the input is already sorted?"]
        },
        {
          id: "sorting-algorithms-q3",
          prompt: "Implement the merge sort algorithm and explain its divide-and-conquer approach. Why is it more efficient than simple sorting algorithms?",
          difficulty: "medium",
          solution: "Merge sort divides the array into two halves, recursively sorts them, and then merges the sorted halves. It has a time complexity of O(n log n) in all cases, making it more efficient than simple O(n^2) algorithms like bubble, insertion, or selection sort for large datasets. Its divide-and-conquer strategy processes smaller problems independently before combining results.",
          hints: ["Focus on the merging step of two sorted arrays", "Think recursively - how do you sort each half?", "Analyze the time complexity at each level of recursion"]
        },
        {
          id: "sorting-algorithms-q4",
          prompt: "Explain the quicksort algorithm, including its partitioning strategy. Discuss scenarios where quicksort might perform poorly and how to mitigate them.",
          difficulty: "medium",
          solution: "Quicksort selects a 'pivot' element and partitions the array so elements less than the pivot are on one side and greater elements on the other. It recursively sorts the sub-arrays. Worst-case O(n^2) occurs with already sorted arrays or when the smallest/largest element is always chosen as pivot. This can be mitigated by selecting a random pivot, using median-of-three, or implementing hybrid approaches with insertion sort for small arrays.",
          hints: ["Consider what makes a good pivot selection strategy", "Think about the worst possible input for quicksort", "How does partition placement affect performance?"]
        },
        {
          id: "sorting-algorithms-q5",
          prompt: "Design a hybrid sorting algorithm that combines the strengths of quicksort and insertion sort. Explain when and why this hybrid approach would outperform either algorithm used alone.",
          difficulty: "hard",
          solution: "A hybrid algorithm can use quicksort for the overall array but switch to insertion sort for small subarrays (typically less than 10-20 elements). This works because insertion sort has less overhead and performs well on small, nearly-sorted arrays, while quicksort efficiently handles larger datasets. The hybrid approach eliminates quicksort's recursion overhead for small arrays while maintaining O(n log n) average performance for the complete dataset.",
          hints: ["Consider the overhead of recursive calls in quicksort", "At what array size does insertion sort become more efficient?", "Think about how to implement the transition between algorithms"]
        }
      ]
    },
    {
      id: "2",
      icon: "Hash",
      title: "Searching Algorithms",
      description: "Master linear search, binary search, and other techniques for finding elements in data structures.",
      slug: "searching-algorithms",
      category: "DSA",
      questions: [
        {
          id: "searching-algorithms-q1",
          prompt: "Explain linear search and its time complexity. When would you use linear search despite its lower efficiency compared to other search algorithms?",
          difficulty: "easy",
          solution: "Linear search sequentially checks each element until it finds the target or reaches the end. Time complexity is O(n) in the worst case. You would use linear search when: (1) the array is unsorted and there's no time/memory to sort it first, (2) the array is small enough that the overhead of more complex algorithms isn't justified, (3) you need to find all occurrences of an element, not just one, or (4) when performing a one-time search where setup time matters.",
          hints: ["Think about scenarios where preprocessing doesn't make sense", "Consider the overhead of more complex search algorithms", "What if elements don't have a natural ordering?"]
        },
        {
          id: "searching-algorithms-q2",
          prompt: "Implement binary search for a sorted array and analyze its time and space complexity.",
          difficulty: "easy",
          solution: "Binary search works by repeatedly dividing the search range in half. If the value of the search key is less than the item in the middle of the interval, narrow the interval to the lower half; otherwise, narrow it to the upper half. Time complexity is O(log n) because we divide the search space in half each time. Space complexity is O(1) for iterative implementation or O(log n) for recursive implementation due to the call stack.",
          hints: ["Remember the array must be sorted first", "Be careful with the calculation of the middle index", "Think about how to handle the base case"]
        },
        {
          id: "searching-algorithms-q3",
          prompt: "Explain how hash-based searching works. Discuss collision resolution techniques and their impact on search performance.",
          difficulty: "medium",
          solution: "Hash-based searching uses a hash function to compute an index where an element should be stored/found. Collisions occur when different elements hash to the same index. Resolution techniques include: (1) Chaining - storing colliding elements in a linked list at the hash index, (2) Open addressing - finding another open slot through linear probing, quadratic probing, or double hashing. The choice affects search performance: chaining has O(1 + α) average case where α is the load factor, while open addressing varies based on the probing method and can degrade to O(n) with high load factors.",
          hints: ["Consider how load factor affects performance", "Compare chaining vs. open addressing for different scenarios", "Think about how deletion works with different resolution techniques"]
        },
        {
          id: "searching-algorithms-q4",
          prompt: "Implement a search algorithm for a skip list data structure and explain its efficiency compared to binary search trees and sorted arrays.",
          difficulty: "medium",
          solution: "A skip list search starts at the top level and moves right until it finds a value greater than the target, then drops down a level and continues. Time complexity is O(log n) on average. Compared to binary search trees, skip lists have similar average case but with simpler implementation and no rebalancing concerns. Compared to sorted arrays, skip lists offer O(log n) insertions and deletions versus O(n), but use more space and have slightly higher search constants.",
          hints: ["Think about how the layered structure accelerates searches", "Consider probabilistic aspects of skip lists", "How does a skip list maintain its balanced nature?"]
        },
        {
          id: "searching-algorithms-q5",
          prompt: "Design an algorithm to search for a pattern in a text using the Knuth-Morris-Pratt (KMP) algorithm. Explain the concept of the 'failure function' and how it improves efficiency.",
          difficulty: "hard",
          solution: "The KMP algorithm preprocesses the pattern to build a 'failure function' (or 'partial match' table) that indicates the longest proper prefix that is also a suffix for each position. During the search, when a mismatch occurs at position j in the pattern, instead of starting over or backing up the text pointer, we use the failure function to shift the pattern by j - failure[j-1] positions. This avoids redundant comparisons by using previously matched characters, improving worst-case time complexity from O(mn) in naive approach to O(m+n) where m is pattern length and n is text length.",
          hints: ["Focus on how the algorithm avoids redundant comparisons", "Carefully trace the preprocessing step to build the failure function", "Think about how pattern self-similarity is exploited"]
        }
      ]
    },
    {
      id: "3",
      icon: "GitBranch",
      title: "Binary Trees",
      description: "Understand tree traversals, balancing, and optimization techniques with practice problems.",
      slug: "binary-trees",
      category: "DSA",
      questions: [
        {
          id: "binary-trees-q1",
          prompt: "Implement a binary search tree and explain its properties and operations.",
          difficulty: "easy",
          solution: "A binary search tree (BST) is a binary tree where for each node, all elements in the left subtree are less than the node's value, and all elements in the right subtree are greater. Properties: (1) Left child < parent < right child, (2) No duplicate values. Operations: Insert, search, delete, and traversal (in-order, pre-order, post-order).",
          hints: ["Remember the properties of a BST", "Understand how to insert, search, and delete nodes", "Practice implementing these operations"]
        },
        {
          id: "binary-trees-q2",
          prompt: "Implement a balanced binary search tree (e.g., AVL or Red-Black tree) and explain its advantages over unbalanced BSTs.",
          difficulty: "medium",
          solution: "Balanced BSTs maintain a height of O(log n) by ensuring that the difference in heights between left and right subtrees is at most 1. AVL trees use rotations to maintain balance after insertions and deletions. Red-Black trees use color coding and rotations to ensure balance. Advantages: O(log n) time complexity for all operations, better worst-case performance than unbalanced BSTs.",
          hints: ["Understand the properties of AVL and Red-Black trees", "Practice implementing these balanced trees", "Compare their time complexity and advantages"]
        },
        {
          id: "binary-trees-q3",
          prompt: "Design a binary search tree algorithm to find the k-th smallest element in a BST.",
          difficulty: "hard",
          solution: "Use an in-order traversal to visit nodes in ascending order. Keep a count of visited nodes until reaching the k-th node. This approach works because in-order traversal of a BST visits nodes in sorted order.",
          hints: ["Think about how to traverse the BST in sorted order", "Use a counter to track the number of visited nodes", "Practice implementing this algorithm"]
        }
      ]
    },
    {
      id: "4",
      icon: "Network",
      title: "Graph Algorithms",
      description: "Explore BFS, DFS, shortest paths, and minimum spanning tree algorithms.",
      slug: "graph-algorithms",
      category: "DSA",
      questions: [
        {
          id: "graph-algorithms-q1",
          prompt: "Implement a breadth-first search (BFS) algorithm and explain its use cases.",
          difficulty: "easy",
          solution: "BFS explores all nodes at the current depth level before moving on to nodes at the next depth level. Use cases: (1) Finding shortest paths in unweighted graphs, (2) Topological sorting, (3) Network routing.",
          hints: ["Understand the BFS algorithm", "Practice implementing BFS", "Consider its use cases in different scenarios"]
        },
        {
          id: "graph-algorithms-q2",
          prompt: "Implement a depth-first search (DFS) algorithm and explain its use cases.",
          difficulty: "easy",
          solution: "DFS explores as far as possible along each branch before backtracking. Use cases: (1) Finding cycles in graphs, (2) Topological sorting, (3) Solving puzzles like mazes.",
          hints: ["Understand the DFS algorithm", "Practice implementing DFS", "Consider its use cases in different scenarios"]
        },
        {
          id: "graph-algorithms-q3",
          prompt: "Implement Dijkstra's algorithm to find the shortest path in a weighted graph.",
          difficulty: "medium",
          solution: "Dijkstra's algorithm finds the shortest path from a source node to all other nodes in a weighted graph. It uses a priority queue to always expand the node with the smallest tentative distance. Time complexity: O((V+E) log V) where V is the number of vertices and E is the number of edges.",
          hints: ["Understand the Dijkstra's algorithm", "Practice implementing Dijkstra's algorithm", "Consider its time complexity"]
        },
        {
          id: "graph-algorithms-q4",
          prompt: "Implement Prim's algorithm to find the minimum spanning tree of a weighted graph.",
          difficulty: "medium",
          solution: "Prim's algorithm constructs a minimum spanning tree by iteratively adding the lightest edge that connects a tree to a non-tree vertex. Time complexity: O(E log V) where E is the number of edges and V is the number of vertices.",
          hints: ["Understand the Prim's algorithm", "Practice implementing Prim's algorithm", "Consider its time complexity"]
        },
        {
          id: "graph-algorithms-q5",
          prompt: "Implement Kruskal's algorithm to find the minimum spanning tree of a weighted graph.",
          difficulty: "medium",
          solution: "Kruskal's algorithm constructs a minimum spanning tree by sorting all edges in non-decreasing order and adding the next lightest edge that doesn't form a cycle. Time complexity: O(E log E) where E is the number of edges.",
          hints: ["Understand the Kruskal's algorithm", "Practice implementing Kruskal's algorithm", "Consider its time complexity"]
        }
      ]
    },
    {
      id: "5",
      icon: "Hash",
      title: "Hash Tables",
      description: "Master hashing algorithms, collision resolution, and efficient lookup operations.",
      slug: "hash-tables",
      category: "DSA",
      questions: [
        {
          id: "hash-tables-q1",
          prompt: "Implement a hash table and explain its properties and operations.",
          difficulty: "easy",
          solution: "A hash table uses a hash function to map keys to indices in an array. Properties: (1) Fast average-time complexity for insertions, deletions, and lookups, (2) Requires a good hash function to minimize collisions. Operations: Insert, search, and delete.",
          hints: ["Understand the hash table data structure", "Practice implementing hash tables", "Consider collision resolution techniques"]
        },
        {
          id: "hash-tables-q2",
          prompt: "Implement a hash table with open addressing and explain its advantages over chaining.",
          difficulty: "medium",
          solution: "Open addressing uses linear probing, quadratic probing, or double hashing to resolve collisions. Advantages: No need for additional data structures like linked lists, better space efficiency. Disadvantages: Can degrade to O(n) time complexity with poor hash function.",
          hints: ["Understand open addressing collision resolution techniques", "Practice implementing hash tables with open addressing", "Compare with chaining for different scenarios"]
        },
        {
          id: "hash-tables-q3",
          prompt: "Design a hash table algorithm to handle collisions using chaining.",
          difficulty: "hard",
          solution: "Chaining involves storing colliding elements in a linked list at each hash index. Advantages: Simple implementation, easy to handle collisions. Disadvantages: Can lead to O(n) time complexity in the worst case due to linked list traversal.",
          hints: ["Understand chaining collision resolution technique", "Practice implementing hash tables with chaining", "Consider trade-offs between simplicity and performance"]
        }
      ]
    },
    {
      id: "6",
      icon: "Layers",
      title: "Stack & Queue",
      description: "Learn about LIFO and FIFO data structures and their applications in solving problems.",
      slug: "stack-queue",
      category: "DSA",
      questions: [
        {
          id: "stack-queue-q1",
          prompt: "Implement a stack and explain its properties and operations.",
          difficulty: "easy",
          solution: "A stack is a Last-In-First-Out (LIFO) data structure. Properties: (1) Last element added is the first to be removed, (2) Operations: Push (add element), Pop (remove element), Peek (view top element).",
          hints: ["Understand the stack data structure", "Practice implementing stacks", "Consider its use cases in different scenarios"]
        },
        {
          id: "stack-queue-q2",
          prompt: "Implement a queue and explain its properties and operations.",
          difficulty: "easy",
          solution: "A queue is a First-In-First-Out (FIFO) data structure. Properties: (1) First element added is the first to be removed, (2) Operations: Enqueue (add element), Dequeue (remove element), Peek (view front element).",
          hints: ["Understand the queue data structure", "Practice implementing queues", "Consider its use cases in different scenarios"]
        },
        {
          id: "stack-queue-q3",
          prompt: "Design a stack algorithm to find the maximum element in a stack in O(1) time.",
          difficulty: "medium",
          solution: "Use a second stack to keep track of the maximum values. Push each element onto both stacks. When popping, only pop from the main stack if the popped element is the current maximum. This allows you to maintain the maximum in O(1) time.",
          hints: ["Think about how to keep track of the maximum element", "Use a second stack to store maximum values", "Practice implementing this algorithm"]
        }
      ]
    },
    {
      id: "7",
      icon: "ArrowRightLeft",
      title: "Linked Lists",
      description: "Understand singly and doubly linked lists, operations, and problem-solving techniques.",
      slug: "linked-lists",
      category: "DSA",
      questions: [
        {
          id: "linked-lists-q1",
          prompt: "Implement a singly linked list and explain its properties and operations.",
          difficulty: "easy",
          solution: "A singly linked list consists of nodes where each node contains a value and a pointer to the next node. Properties: (1) Nodes are connected in a linear fashion, (2) Operations: Insert, search, delete, and traversal.",
          hints: ["Understand the singly linked list data structure", "Practice implementing singly linked lists", "Consider its use cases in different scenarios"]
        },
        {
          id: "linked-lists-q2",
          prompt: "Implement a doubly linked list and explain its properties and operations.",
          difficulty: "medium",
          solution: "A doubly linked list consists of nodes where each node contains a value, a pointer to the next node, and a pointer to the previous node. Properties: (1) Nodes are connected in a bidirectional fashion, (2) Operations: Insert, search, delete, and traversal.",
          hints: ["Understand the doubly linked list data structure", "Practice implementing doubly linked lists", "Consider its use cases in different scenarios"]
        },
        {
          id: "linked-lists-q3",
          prompt: "Design a linked list algorithm to find the k-th last element in a linked list.",
          difficulty: "hard",
          solution: "Use two pointers: one starting at the head and moving k steps forward, the other starting at the head. Move both pointers until the first pointer reaches the end. The second pointer will be at the k-th last element.",
          hints: ["Think about how to traverse the linked list efficiently", "Use two pointers to find the k-th last element", "Practice implementing this algorithm"]
        }
      ]
    },
    {
      id: "8",
      icon: "RefreshCw",
      title: "Dynamic Programming",
      description: "Solve complex optimization problems using memoization and tabulation methods.",
      slug: "dynamic-programming",
      category: "DSA",
      questions: [
        {
          id: "dynamic-programming-q1",
          prompt: "Implement a dynamic programming solution to the Fibonacci sequence.",
          difficulty: "easy",
          solution: "Use memoization to store previously computed Fibonacci numbers. Base cases: F(0) = 0, F(1) = 1. Recursive relation: F(n) = F(n-1) + F(n-2).",
          hints: ["Understand the Fibonacci sequence", "Use memoization to store computed values", "Practice implementing dynamic programming solutions"]
        },
        {
          id: "dynamic-programming-q2",
          prompt: "Implement a dynamic programming solution to the knapsack problem.",
          difficulty: "medium",
          solution: "Use a 2D table to store the maximum value that can be obtained with a given capacity. Base cases: if capacity is 0 or items are empty, return 0. Recursive relation: if item weight is less than or equal to capacity, take maximum of including or excluding item. Otherwise, exclude item.",
          hints: ["Understand the knapsack problem", "Use a 2D table to store computed values", "Practice implementing dynamic programming solutions"]
        },
        {
          id: "dynamic-programming-q3",
          prompt: "Design a dynamic programming algorithm to find the longest common subsequence of two strings.",
          difficulty: "hard",
          solution: "Use a 2D table to store the lengths of longest common subsequences. Base cases: if one string is empty, return 0. Recursive relation: if characters match, add 1 to diagonal value; otherwise, take maximum of left or top value.",
          hints: ["Think about how to build the longest common subsequence", "Use a 2D table to store computed values", "Practice implementing dynamic programming solutions"]
        }
      ]
    },
    {
      id: "9",
      icon: "Share2",
      title: "Greedy Algorithms",
      description: "Learn how to make locally optimal choices to find global optimum solutions.",
      slug: "greedy-algorithms",
      category: "DSA",
      questions: [
        {
          id: "greedy-algorithms-q1",
          prompt: "Show why picking the largest coin first can fail for denominations 1, 3, and 4.",
          difficulty: "easy",
          solution: "For amount 6, the greedy choice produces 4 + 1 + 1, but 3 + 3 uses one fewer coin.",
          hints: ["Try making 6", "Start with 4 to see the greedy result", "Try two coins of value 3"]
        },
        {
          id: "greedy-algorithms-q2",
          prompt: "Choose the maximum number of non-overlapping activities from a list of start and end times.",
          difficulty: "medium",
          solution: "Sort by finish time and take the next activity whose start is at least the previous finish. The runtime is O(n log n).",
          hints: ["Think about how to leave the most room for later activities", "Sort by finish time", "Track the last finish time"]
        },
        {
          id: "greedy-algorithms-q3",
          prompt: "Prove that the earliest-finish rule is optimal for unweighted interval scheduling.",
          difficulty: "hard",
          solution: "Replace the first interval in an optimal schedule with the earliest-finishing interval. Every later interval still fits. Apply the same exchange to the remaining intervals.",
          hints: ["Compare the greedy choice to the first interval of an optimal schedule", "An earlier finish leaves the later schedule feasible", "Repeat on the remaining intervals"]
        }
      ]
    },
    {
      id: "10",
      icon: "BarChart2",
      title: "Complexity Analysis",
      description: "Understand time and space complexity analysis for algorithms and data structures.",
      slug: "complexity-analysis",
      category: "DSA",
      questions: [
        {
          id: "complexity-analysis-q1",
          prompt: "Analyze the time complexity of the quicksort algorithm.",
          difficulty: "easy",
          solution: "Quicksort has an average time complexity of O(n log n) and a worst-case time complexity of O(n^2).",
          hints: ["Understand the quicksort algorithm", "Analyze its time complexity", "Consider the best, average, and worst-case scenarios"]
        },
        {
          id: "complexity-analysis-q2",
          prompt: "Analyze the space complexity of the quicksort algorithm.",
          difficulty: "easy",
          solution: "Quicksort has a space complexity of O(log n) due to the recursion stack.",
          hints: ["Understand the quicksort algorithm", "Analyze its space complexity", "Consider the recursion stack"]
        },
        {
          id: "complexity-analysis-q3",
          prompt: "Analyze the time complexity of the merge sort algorithm.",
          difficulty: "easy",
          solution: "Merge sort has a time complexity of O(n log n).",
          hints: ["Understand the merge sort algorithm", "Analyze its time complexity", "Consider the divide-and-conquer approach"]
        },
        {
          id: "complexity-analysis-q4",
          prompt: "Analyze the space complexity of the merge sort algorithm.",
          difficulty: "easy",
          solution: "Merge sort has a space complexity of O(n) due to the additional space used for merging.",
          hints: ["Understand the merge sort algorithm", "Analyze its space complexity", "Consider the additional space used for merging"]
        },
        {
          id: "complexity-analysis-q5",
          prompt: "Analyze the time complexity of the binary search algorithm.",
          difficulty: "easy",
          solution: "Binary search has a time complexity of O(log n).",
          hints: ["Understand the binary search algorithm", "Analyze its time complexity", "Consider the divide-and-conquer approach"]
        }
      ]
    }
  ];
};

export const getMathTopics = (): Topic[] => {
  return [];
};

/** The placement-test track. Lesson content for each topic is served by /api/topic/all-content. */
export const getPlacementTopics = (): Topic[] => [
  {
    id: "p1",
    icon: "Calculator",
    title: "Quantitative Aptitude",
    description: "Percentages, profit and loss, ratios, averages, interest, speed and distance, and time and work, the way campus tests ask them.",
    slug: "quantitative-aptitude",
    category: "Aptitude",
    questions: [
      {
        id: "quantitative-aptitude-q1",
        prompt: "A price is raised by 10% and then lowered by 10%. Is the final price the same as the original? Explain with numbers.",
        difficulty: "easy",
        solution: "No. Starting from 100, a 10% rise gives 110 and a 10% fall from 110 gives 99, a net decrease of 1%. The second change applies to a larger base. The rule a + b + ab/100 gives 10 - 10 - 1 = -1%.",
        hints: ["Start from a price of 100.", "The second percentage applies to the new price, not the original.", "Use a + b + ab/100."]
      },
      {
        id: "quantitative-aptitude-q2",
        prompt: "Why is the average speed of a round trip at 60 km/h out and 40 km/h back not 50 km/h? What is it?",
        difficulty: "medium",
        solution: "The car spends more time at the slower speed, so the average is weighted towards 40. Average speed = total distance / total time = 2uv / (u + v) = 2 x 60 x 40 / 100 = 48 km/h.",
        hints: ["Average speed is total distance over total time.", "Try a distance of 120 km each way.", "Which speed does the car spend longer at?"]
      },
      {
        id: "quantitative-aptitude-q3",
        prompt: "A can do a job in 12 days and B in 18 days. They work together for 4 days, then A leaves. How long does B take to finish?",
        difficulty: "hard",
        solution: "Total work = LCM(12, 18) = 36 units. A does 3 units a day and B does 2, so together 5 a day. In 4 days they finish 20 units, leaving 16. B alone needs 16 / 2 = 8 more days.",
        hints: ["Take the total work as the LCM of 12 and 18.", "Work out how much is done in the first 4 days.", "Divide what is left by B's daily rate."]
      }
    ]
  },
  {
    id: "p2",
    icon: "Brain",
    title: "Logical Reasoning",
    description: "Series, coding-decoding, directions, blood relations, syllogisms and seating arrangements, each with a method you can draw.",
    slug: "logical-reasoning",
    category: "Aptitude",
    questions: [
      {
        id: "logical-reasoning-q1",
        prompt: "Find the next term in 1, 4, 9, 16, 25, ? and explain the pattern in two ways.",
        difficulty: "easy",
        solution: "36. The terms are the squares 1^2 to 5^2, so the next is 6^2 = 36. Equivalently, the differences are the odd numbers 3, 5, 7, 9, so the next difference is 11 and 25 + 11 = 36.",
        hints: ["Look at the differences between terms.", "Are these special numbers?", "Check both patterns give the same answer."]
      },
      {
        id: "logical-reasoning-q2",
        prompt: "Eight people sit around a circular table facing the centre. Explain which direction is 'left' and how you would place the first person.",
        difficulty: "medium",
        solution: "When everyone faces the centre, a person's left is clockwise and their right is anticlockwise. Fix the person with the most definite clue at any seat (rotations of a circle are equivalent), then place the others relative to them, one clue at a time.",
        hints: ["Imagine sitting at the bottom of the circle facing up.", "In a circle, the first seat can be anywhere.", "Start with the clue that fixes the most."]
      },
      {
        id: "logical-reasoning-q3",
        prompt: "Statements: All engineers are graduates. No graduate is unemployed. Does 'No engineer is unemployed' follow? Use a Venn diagram.",
        difficulty: "hard",
        solution: "Yes. The engineer circle lies inside the graduate circle, and the graduate circle does not overlap the unemployed circle, so no engineer can be unemployed. The conclusion follows definitely.",
        hints: ["Draw engineers inside graduates.", "Draw unemployed completely outside graduates.", "Can the engineer circle reach the unemployed circle?"]
      }
    ]
  },
  {
    id: "p3",
    icon: "BookOpen",
    title: "Verbal Ability",
    description: "Grammar and error spotting, vocabulary, para jumbles and reading comprehension for the English sections of placement tests.",
    slug: "verbal-ability",
    category: "Aptitude",
    questions: [
      {
        id: "verbal-ability-q1",
        prompt: "Correct the sentence: 'One of my friends have gone to Pune.' Explain the rule.",
        difficulty: "easy",
        solution: "'One of my friends has gone to Pune.' The subject is 'one', which is singular, so the verb must be singular. 'Of my friends' is a phrase that does not change the subject.",
        hints: ["Find the real subject of the sentence.", "Ignore the phrase starting with 'of'.", "Is 'one' singular or plural?"]
      },
      {
        id: "verbal-ability-q2",
        prompt: "How do you find the opening sentence of a para jumble?",
        difficulty: "medium",
        solution: "The opening sentence introduces the topic and can stand alone. It usually has no pronoun referring back (it, they, this) and no linking word such as however, therefore or also. Then link the other sentences in pairs using pronouns and connectives.",
        hints: ["Which sentence makes sense with nothing before it?", "Look for pronouns that need an earlier noun.", "Connectives like 'however' never start a paragraph."]
      },
      {
        id: "verbal-ability-q3",
        prompt: "In a reading comprehension question, an option is true in real life but is not stated in the passage. Should you choose it? Why?",
        difficulty: "hard",
        solution: "No. Reading comprehension asks what the passage says or implies. An option that goes beyond the passage, even if it is true, is not supported by the text. Choose the option the passage supports, and be careful with extreme words like always or never.",
        hints: ["What is the question really testing?", "Can you point to the line that supports it?", "Watch for options that generalise."]
      }
    ]
  },
  {
    id: "p4",
    icon: "Database",
    title: "SQL Queries",
    description: "Filtering, joins, grouping, NULLs, subqueries and window functions for technical MCQs and written SQL rounds.",
    slug: "sql-queries",
    category: "CS Fundamentals",
    questions: [
      {
        id: "sql-queries-q1",
        prompt: "What is the difference between WHERE and HAVING? Give an example of each.",
        difficulty: "easy",
        solution: "WHERE filters rows before grouping, so it cannot use aggregates. HAVING filters groups after GROUP BY, so it can. Example: WHERE salary > 30000 keeps rows; GROUP BY dept_id HAVING COUNT(*) > 5 keeps departments with more than five employees.",
        hints: ["Recall the order FROM, WHERE, GROUP BY, HAVING, SELECT.", "Which clause can see COUNT(*)?", "One filters rows, the other filters groups."]
      },
      {
        id: "sql-queries-q2",
        prompt: "Write a query to list departments that have no employees. Why is NOT EXISTS safer than NOT IN here?",
        difficulty: "medium",
        solution: "SELECT d.dept_name FROM Departments d WHERE NOT EXISTS (SELECT 1 FROM Employees e WHERE e.dept_id = d.dept_id). NOT IN returns no rows at all if the subquery contains a NULL dept_id, because comparing with NULL is never true. NOT EXISTS is not affected by NULLs. A LEFT JOIN with WHERE e.emp_id IS NULL also works.",
        hints: ["Think of it as an anti-join.", "What does x <> NULL evaluate to?", "Try LEFT JOIN and check for NULL on the right."]
      },
      {
        id: "sql-queries-q3",
        prompt: "Find the employees with the second-highest distinct salary in each department. Explain how ties are handled.",
        difficulty: "hard",
        solution: "Use DENSE_RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) in a subquery and keep rows where the rank = 2. DENSE_RANK gives tied salaries the same rank with no gaps, so every employee sharing the second-highest distinct salary is returned. RANK would skip a number after a tie, and ROW_NUMBER would pick only one of the tied rows.",
        hints: ["You need a ranking within each department.", "Compare RANK, DENSE_RANK and ROW_NUMBER on 100, 90, 90, 80.", "Filter the rank in an outer query."]
      }
    ]
  },
  {
    id: "p5",
    icon: "Table",
    title: "DBMS Fundamentals",
    description: "Keys, functional dependencies, normal forms, ACID transactions, isolation levels and indexes.",
    slug: "dbms-fundamentals",
    category: "CS Fundamentals",
    questions: [
      {
        id: "dbms-fundamentals-q1",
        prompt: "Explain the four ACID properties with the example of a bank transfer.",
        difficulty: "easy",
        solution: "Atomicity: the debit and credit both happen or neither does. Consistency: the total money and constraints such as no negative balance still hold afterwards. Isolation: another transaction never sees the money debited but not yet credited. Durability: once committed, the transfer survives a crash.",
        hints: ["A transfer is two updates.", "What happens if the system crashes between them?", "What could another user see half-way through?"]
      },
      {
        id: "dbms-fundamentals-q2",
        prompt: "Enrolment(StudentID, CourseID, StudentName, Grade) has key (StudentID, CourseID). Which normal form does it break, and how do you fix it?",
        difficulty: "medium",
        solution: "It breaks 2NF, because StudentName depends only on StudentID, which is part of the composite key (a partial dependency). Fix it by moving StudentName into Student(StudentID, StudentName) and keeping Enrolment(StudentID, CourseID, Grade).",
        hints: ["Write the functional dependencies.", "Does StudentName depend on the course?", "2NF forbids partial dependencies."]
      },
      {
        id: "dbms-fundamentals-q3",
        prompt: "Describe dirty reads, non-repeatable reads and phantom reads, and the weakest isolation level that prevents each.",
        difficulty: "hard",
        solution: "A dirty read sees another transaction's uncommitted change; Read Committed prevents it. A non-repeatable read gets a different value when re-reading the same row because another transaction committed an update; Repeatable Read prevents it. A phantom read sees new rows appear in a repeated range query; Serializable prevents it.",
        hints: ["Each anomaly is one transaction seeing another's change at the wrong time.", "List the levels from weakest to strongest.", "Phantoms are about new rows, not changed ones."]
      }
    ]
  },
  {
    id: "p6",
    icon: "Cpu",
    title: "Operating Systems",
    description: "Processes and threads, CPU scheduling, synchronisation, deadlocks, paging and virtual memory.",
    slug: "operating-systems",
    category: "CS Fundamentals",
    questions: [
      {
        id: "operating-systems-q1",
        prompt: "What is the difference between a process and a thread?",
        difficulty: "easy",
        solution: "A process is a running program with its own address space. Threads are units of execution inside a process: they share its code, heap, globals and open files but each has its own stack and registers. Threads are cheaper to create and switch between, but sharing memory means they need synchronisation.",
        hints: ["What does each one own?", "What do threads share?", "Why do threads need locks?"]
      },
      {
        id: "operating-systems-q2",
        prompt: "P1 = 24 ms, P2 = 3 ms and P3 = 3 ms arrive at time 0. Compare the average waiting time under FCFS and SJF.",
        difficulty: "medium",
        solution: "FCFS in order P1, P2, P3 gives waiting times 0, 24 and 27, an average of 17 ms. SJF runs P2, P3, P1 with waiting times 0, 3 and 6, an average of 3 ms. Running short jobs first reduces the average waiting time.",
        hints: ["Draw a Gantt chart for each order.", "Waiting time is the start time when all arrive at 0.", "Average the three waiting times."]
      },
      {
        id: "operating-systems-q3",
        prompt: "Two threads each need locks A and B and can deadlock. Explain why, and give a fix that breaks one of the four conditions.",
        difficulty: "hard",
        solution: "If T1 takes A then waits for B while T2 takes B then waits for A, all four conditions hold: mutual exclusion, hold and wait, no preemption and circular wait. Making every thread acquire the locks in the same global order (A before B) breaks circular wait, so deadlock cannot happen.",
        hints: ["Write the sequence of lock requests for each thread.", "List the four Coffman conditions.", "Which condition is easiest to break in code?"]
      }
    ]
  },
  {
    id: "p7",
    icon: "Network",
    title: "Computer Networks",
    description: "OSI and TCP/IP layers, TCP and UDP, IP addressing and subnets, DNS, HTTP and the devices that connect networks.",
    slug: "computer-networks",
    category: "CS Fundamentals",
    questions: [
      {
        id: "computer-networks-q1",
        prompt: "Compare TCP and UDP and give one application suited to each.",
        difficulty: "easy",
        solution: "TCP is connection-oriented, reliable and ordered, with a three-way handshake, acknowledgements and retransmission; it suits file downloads, web pages and email. UDP has no connection or retransmission, so it has lower delay; it suits live video calls, online games and DNS lookups.",
        hints: ["Which one guarantees delivery and order?", "When is a late packet useless?", "Think about a download versus a video call."]
      },
      {
        id: "computer-networks-q2",
        prompt: "How many usable hosts are in a /27 subnet, and what are its network and broadcast addresses if it starts at 192.168.1.32?",
        difficulty: "medium",
        solution: "A /27 has 32 - 27 = 5 host bits, so 2^5 = 32 addresses and 30 usable hosts. Starting at 192.168.1.32, the network address is 192.168.1.32, the broadcast address is 192.168.1.63, and the usable hosts are .33 to .62.",
        hints: ["Count the host bits.", "Subtract the network and broadcast addresses.", "The block size is 32, so the range ends at 32 + 31."]
      },
      {
        id: "computer-networks-q3",
        prompt: "Describe what happens, layer by layer, when you open https://example.com in a browser.",
        difficulty: "hard",
        solution: "DNS resolves example.com to an IP address. The browser opens a TCP connection to port 443 with the SYN, SYN-ACK, ACK handshake, then TLS sets up encryption. The browser sends an HTTP GET request and the server returns the page. At the network layer IP routes the packets hop by hop through routers, and on the local network ARP finds the MAC address of the default gateway.",
        hints: ["Start with turning the name into an address.", "Which transport protocol and port does HTTPS use?", "Where do routers and ARP come in?"]
      }
    ]
  },
  {
    id: "p8",
    icon: "Boxes",
    title: "OOP Concepts",
    description: "Encapsulation, abstraction, inheritance and polymorphism in Java, C++ and Python, with the output questions tests like to ask.",
    slug: "oop-concepts",
    category: "CS Fundamentals",
    questions: [
      {
        id: "oop-concepts-q1",
        prompt: "Explain the four pillars of OOP with one example each.",
        difficulty: "easy",
        solution: "Encapsulation: a BankAccount keeps its balance private and changes it only through deposit and withdraw. Abstraction: a caller uses a Shape's area() method without knowing the formula. Inheritance: Dog extends Animal and reuses its behaviour. Polymorphism: calling speak() on an Animal reference runs Dog's or Cat's version depending on the object.",
        hints: ["Hide data, hide details, share behaviour, vary behaviour.", "Use one small class for each.", "Polymorphism is about which method runs."]
      },
      {
        id: "oop-concepts-q2",
        prompt: "What is the difference between method overloading and method overriding?",
        difficulty: "medium",
        solution: "Overloading defines several methods with the same name but different parameter lists in one class; the compiler picks one at compile time. Overriding redefines an inherited method with the same signature in a subclass; the version that runs is chosen at run time from the object's actual type.",
        hints: ["One is about parameters, the other about subclasses.", "When is each call resolved?", "Which one gives run-time polymorphism?"]
      },
      {
        id: "oop-concepts-q3",
        prompt: "In C++, Base* p = new Derived(); p->show(); prints 'Base'. Why, and how do you make it print 'Derived'?",
        difficulty: "hard",
        solution: "show() is not virtual, so the call is bound at compile time to the pointer's declared type, Base. Declaring show() as virtual in Base (and overriding it in Derived) makes the call go through the vtable at run time, so Derived::show runs. A virtual destructor is also needed when deleting through a base pointer.",
        hints: ["What decides which function runs for a non-virtual call?", "Which keyword enables dynamic dispatch?", "Think about the vtable."]
      }
    ]
  }
];

export const getAllTopics = (): Topic[] => {
  return [...getDSATopics(), ...getPlacementTopics()];
};

export const getTopicBySlug = (slug: string): Topic | undefined => {
  return getAllTopics().find(topic => topic.slug === slug);
};

// Helper function to generate questions for each topic
function generateQuestions(topicSlug: string): Question[] {
  // This is a fallback function used for topics that don't have specific questions defined
  // With our enhanced topics above, this will rarely be used
  const questions: Question[] = [
    {
      id: `${topicSlug}-q1`,
      prompt: `Basic question about ${topicSlug.replace(/-/g, ' ')}`,
      difficulty: 'easy',
      solution: `Solution to the basic question about ${topicSlug.replace(/-/g, ' ')}`,
      hints: ['Hint 1', 'Hint 2', 'Hint 3']
    },
    {
      id: `${topicSlug}-q2`,
      prompt: `Intermediate question about ${topicSlug.replace(/-/g, ' ')}`,
      difficulty: 'easy',
      solution: `Solution to the intermediate question about ${topicSlug.replace(/-/g, ' ')}`,
      hints: ['Hint 1', 'Hint 2', 'Hint 3']
    },
    {
      id: `${topicSlug}-q3`,
      prompt: `Advanced question about ${topicSlug.replace(/-/g, ' ')}`,
      difficulty: 'medium',
      solution: `Solution to the advanced question about ${topicSlug.replace(/-/g, ' ')}`,
      hints: ['Hint 1', 'Hint 2', 'Hint 3']
    },
    {
      id: `${topicSlug}-q4`,
      prompt: `Complex question about ${topicSlug.replace(/-/g, ' ')}`,
      difficulty: 'medium',
      solution: `Solution to the complex question about ${topicSlug.replace(/-/g, ' ')}`,
      hints: ['Hint 1', 'Hint 2', 'Hint 3']
    },
    {
      id: `${topicSlug}-q5`,
      prompt: `Expert-level question about ${topicSlug.replace(/-/g, ' ')}`,
      difficulty: 'hard',
      solution: `Solution to the expert-level question about ${topicSlug.replace(/-/g, ' ')}`,
      hints: ['Hint 1', 'Hint 2', 'Hint 3']
    }
  ];
  
  return questions;
}
