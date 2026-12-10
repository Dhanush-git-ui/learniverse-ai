import { describe, expect, it } from 'vitest';
import { HOME_TOPIC_TILES } from '@/components/home/topicTiles';
import { getTopicBySlug } from '@/services/TopicService';

describe('home page topic tiles', () => {
  it('every tile opens a topic that exists', () => {
    for (const tile of HOME_TOPIC_TILES) {
      expect(getTopicBySlug(tile.slug), tile.slug).toBeTruthy();
    }
  });
});
