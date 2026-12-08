/** The headings guides are listed under, in the order readers see them. */
export const TOPICS = [
  { id: "start", title: "Getting started" },
  { id: "playing", title: "Playing" },
  { id: "help", title: "Help" },
] as const;

export type TopicId = (typeof TOPICS)[number]["id"];

export function topicTitle(id: TopicId): string {
  return TOPICS.find((t) => t.id === id)!.title;
}
