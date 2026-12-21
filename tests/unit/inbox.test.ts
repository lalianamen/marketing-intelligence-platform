import { describe, expect, it } from "vitest";
import { ebayConversationItems, ebayFeedbackItems } from "../../src/server/inbox";
import { cleanReply, replyLimit, replyPrompt } from "../../src/lib/inbox";

describe("eBay feedback", () => {
  const xml = `<GetFeedbackResponse><Ack>Success</Ack><FeedbackDetailArray>
    <FeedbackDetail><CommentingUser>buyer_1</CommentingUser><CommentText>Broke on arrival &amp; no answer</CommentText><CommentTime>2026-12-01T10:00:00.000Z</CommentTime><CommentType>Negative</CommentType><ItemID>123</ItemID><ItemTitle>Red mug</ItemTitle><TransactionID>9</TransactionID><FeedbackID>F1</FeedbackID></FeedbackDetail>
    <FeedbackDetail><CommentingUser>buyer_2</CommentingUser><CommentText>Great!</CommentText><CommentTime>2026-12-02T10:00:00.000Z</CommentTime><CommentType>Positive</CommentType><ItemID>124</ItemID><TransactionID>10</TransactionID><FeedbackID>F2</FeedbackID></FeedbackDetail>
  </FeedbackDetailArray></GetFeedbackResponse>`;
  it("reads each feedback and asks to answer the negative one", () => {
    const items = ebayFeedbackItems(xml);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ kind: "feedback", externalId: "F1", rating: 1, body: "Broke on arrival & no answer", needsReply: true, productTitle: "Red mug" });
    expect(items[0]!.meta).toMatchObject({ feedbackId: "F1", itemId: "123", transactionId: "9", user: "buyer_1" });
    expect(items[1]).toMatchObject({ rating: 5, needsReply: false });
  });
});

describe("eBay messages", () => {
  it("waits for an answer only when the buyer wrote last", () => {
    const items = ebayConversationItems({
      conversations: [
        { conversationId: "c1", conversationTitle: "About item", referenceId: "123", latestMessage: { messageBody: "<p>Is it in stock?</p>", senderUsername: "buyer_1", createdDate: "2026-12-03T00:00:00Z" } },
        { conversationId: "c2", latestMessage: { messageBody: "Yes", senderUsername: "MyShop", createdDate: "2026-12-03T00:00:00Z" } },
      ],
    }, "myshop");
    expect(items.map((i) => [i.externalId, i.needsReply, i.body])).toEqual([["c1", true, "Is it in stock?"], ["c2", false, "Yes"]]);
  });
});

describe("reply rules", () => {
  it("limits replies where the platform sends them", () => {
    expect(replyLimit("ebay", "feedback")).toBe(80);
    expect(replyLimit("ebay", "message")).toBe(2000);
    expect(replyLimit("etsy", "review")).toBeNull();
  });
  it("builds the AI request and trims the answer", () => {
    const p = replyPrompt({ channel: "ebay", kind: "feedback", body: "Late", rating: 3, productTitle: "Mug", author: "b" }, "Shop", "English");
    expect(p).toContain("At most 80 characters");
    expect(p).toContain("Mug");
    expect(cleanReply(`"${"x".repeat(100)}"`, 80)).toHaveLength(80);
  });
});
