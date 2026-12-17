# X API endpoint inventory

Generated from the public X API v2 OpenAPI document, version 2.175 (218 paths, 277 operations).

This inventory is the implementation checklist for the emulator. The emulator implements the social-management surface end to end and returns X-shaped problem responses for unsupported specialized surfaces.

## Account

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/account` | `getDeveloperAccount` |
| `POST` | `/2/account` | `ensureAccount` |

## Account Activity

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/account_activity/subscriptions/count` | `getAccountActivitySubscriptionCount` |
| `GET` | `/2/account_activity/webhooks/{webhook_id}/subscriptions/all` | `validateAccountActivitySubscription` |
| `POST` | `/2/account_activity/webhooks/{webhook_id}/subscriptions/all` | `createAccountActivitySubscription` |
| `GET` | `/2/account_activity/webhooks/{webhook_id}/subscriptions/all/list` | `getAccountActivitySubscriptions` |
| `DELETE` | `/2/account_activity/webhooks/{webhook_id}/subscriptions/{user_id}/all` | `deleteAccountActivitySubscription` |

## Activity

| Method | Path | Operation |
| --- | --- | --- |
| `DELETE` | `/2/activity/subscriptions` | `deleteActivitySubscriptionsByIds` |
| `GET` | `/2/activity/subscriptions` | `getActivitySubscriptions` |
| `POST` | `/2/activity/subscriptions` | `createActivitySubscription` |
| `DELETE` | `/2/activity/subscriptions/{subscription_id}` | `deleteActivitySubscription` |
| `PUT` | `/2/activity/subscriptions/{subscription_id}` | `updateActivitySubscription` |

## Articles

| Method | Path | Operation |
| --- | --- | --- |
| `POST` | `/2/articles/draft` | `articleCreateDraft` |
| `POST` | `/2/articles/{article_id}/publish` | `articlePublish` |

## Bots

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/bots` | `getBots` |
| `POST` | `/2/bots` | `createBot` |
| `DELETE` | `/2/bots/{id}` | `deleteBot` |
| `PUT` | `/2/bots/{id}` | `updateBot` |
| `DELETE` | `/2/bots/{id}/token` | `revokeBotToken` |
| `POST` | `/2/bots/{id}/token` | `rotateBotToken` |

## Broadcasts

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/broadcasts` | `listBroadcasts` |
| `POST` | `/2/broadcasts` | `createBroadcast` |
| `GET` | `/2/broadcasts/categories` | `listLiveCategories` |
| `GET` | `/2/broadcasts/chat/moderators` | `getChatModerators` |
| `POST` | `/2/broadcasts/chat/moderators` | `addChatModerator` |
| `DELETE` | `/2/broadcasts/chat/moderators/{user_id}` | `removeChatModerator` |
| `GET` | `/2/broadcasts/chat/mutes` | `getChatMutedUsers` |
| `POST` | `/2/broadcasts/chat/mutes` | `muteChatUser` |
| `DELETE` | `/2/broadcasts/chat/mutes/{user_id}` | `unmuteChatUser` |
| `GET` | `/2/broadcasts/scheduled` | `listScheduledBroadcasts` |
| `POST` | `/2/broadcasts/scheduled` | `createScheduledBroadcast` |
| `DELETE` | `/2/broadcasts/scheduled/{id}` | `deleteScheduledBroadcast` |
| `GET` | `/2/broadcasts/scheduled/{id}` | `getScheduledBroadcast` |
| `PUT` | `/2/broadcasts/scheduled/{id}` | `updateScheduledBroadcast` |
| `POST` | `/2/broadcasts/scheduled/{id}/live` | `goLiveScheduledBroadcast` |
| `DELETE` | `/2/broadcasts/{id}` | `deleteBroadcast` |
| `GET` | `/2/broadcasts/{id}` | `getBroadcast` |
| `PUT` | `/2/broadcasts/{id}` | `updateBroadcast` |
| `GET` | `/2/broadcasts/{id}/chat` | `getBroadcastChat` |
| `POST` | `/2/broadcasts/{id}/chat` | `sendBroadcastChat` |
| `POST` | `/2/broadcasts/{id}/chat/mutes` | `muteBroadcastChatUser` |
| `DELETE` | `/2/broadcasts/{id}/chat/mutes/{user_id}` | `unmuteBroadcastChatUser` |
| `DELETE` | `/2/broadcasts/{id}/chat/{message_id}` | `deleteBroadcastChatMessage` |
| `PUT` | `/2/broadcasts/{id}/state` | `updateBroadcastState` |
| `GET` | `/2/region` | `getRegion` |
| `GET` | `/2/sources` | `listSources` |
| `POST` | `/2/sources` | `createSource` |
| `DELETE` | `/2/sources/{id}` | `deleteSource` |
| `GET` | `/2/sources/{id}` | `getSource` |
| `PUT` | `/2/sources/{id}` | `updateSource` |
| `GET` | `/2/sources/{id}/stream_key` | `getSourceStreamKey` |
| `GET` | `/2/users/{id}/broadcasts` | `listUserBroadcasts` |
| `POST` | `/2/users/{id}/broadcasts` | `createUserBroadcast` |
| `DELETE` | `/2/users/{id}/broadcasts/{broadcast_id}` | `deleteUserBroadcast` |
| `GET` | `/2/users/{id}/broadcasts/{broadcast_id}` | `getUserBroadcast` |
| `PUT` | `/2/users/{id}/broadcasts/{broadcast_id}/state` | `updateUserBroadcastState` |
| `GET` | `/2/users/{id}/sources` | `listUserSources` |
| `POST` | `/2/users/{id}/sources` | `createUserSource` |
| `DELETE` | `/2/users/{id}/sources/{source_id}` | `deleteUserSource` |
| `GET` | `/2/users/{id}/sources/{source_id}` | `getUserSource` |
| `PUT` | `/2/users/{id}/sources/{source_id}` | `updateUserSource` |

## Calls

| Method | Path | Operation |
| --- | --- | --- |
| `POST` | `/2/calls` | `createCall` |
| `GET` | `/2/calls/scheduled` | `listScheduledCalls` |
| `POST` | `/2/calls/scheduled` | `scheduleCall` |
| `DELETE` | `/2/calls/scheduled/{id}` | `cancelScheduledCall` |
| `GET` | `/2/calls/scheduled/{id}` | `getScheduledCall` |
| `PUT` | `/2/calls/scheduled/{id}` | `updateScheduledCall` |
| `POST` | `/2/calls/scheduled/{id}/rsvp` | `respondToScheduledCall` |
| `GET` | `/2/calls/{id}` | `getCall` |
| `POST` | `/2/calls/{id}/join` | `joinCall` |
| `POST` | `/2/calls/{id}/leave` | `leaveCall` |

## Chat

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/chat/conversations` | `getChatConversations` |
| `POST` | `/2/chat/conversations/group` | `createChatConversation` |
| `POST` | `/2/chat/conversations/group/initialize` | `initializeChatGroup` |
| `DELETE` | `/2/chat/conversations/{id}` | `deleteChatConversationLegacy` |
| `GET` | `/2/chat/conversations/{id}` | `getChatConversation` |
| `PUT` | `/2/chat/conversations/{id}` | `updateChatGroup` |
| `GET` | `/2/chat/conversations/{id}/admin_requests` | `getChatGroupAdminRequests` |
| `POST` | `/2/chat/conversations/{id}/admin_requests` | `createChatGroupAdminRequest` |
| `POST` | `/2/chat/conversations/{id}/admin_requests/{user_id}/approve` | `approveChatGroupAdminRequest` |
| `POST` | `/2/chat/conversations/{id}/admin_requests/{user_id}/reject` | `rejectChatGroupAdminRequest` |
| `PUT` | `/2/chat/conversations/{id}/admin_settings` | `updateChatGroupAdminSettings` |
| `POST` | `/2/chat/conversations/{id}/admins` | `addChatGroupAdmins` |
| `POST` | `/2/chat/conversations/{id}/admins/remove` | `removeChatGroupAdmins` |
| `DELETE` | `/2/chat/conversations/{id}/archive` | `unarchiveChatConversationLegacy` |
| `POST` | `/2/chat/conversations/{id}/archive` | `archiveChatConversation` |
| `POST` | `/2/chat/conversations/{id}/delete` | `deleteChatConversation` |
| `GET` | `/2/chat/conversations/{id}/events` | `getChatConversationEvents` |
| `POST` | `/2/chat/conversations/{id}/invite` | `enableChatGroupInvite` |
| `POST` | `/2/chat/conversations/{id}/invite/disable` | `disableChatGroupInvite` |
| `GET` | `/2/chat/conversations/{id}/invites/{token}` | `getChatGroupInvite` |
| `POST` | `/2/chat/conversations/{id}/join_requests` | `createChatGroupJoinRequest` |
| `POST` | `/2/chat/conversations/{id}/join_requests/reject` | `rejectChatGroupJoinRequests` |
| `GET` | `/2/chat/conversations/{id}/keys` | `getChatConversationKeys` |
| `POST` | `/2/chat/conversations/{id}/keys` | `addConversationKeys` |
| `POST` | `/2/chat/conversations/{id}/members` | `addChatGroupMembers` |
| `POST` | `/2/chat/conversations/{id}/members/remove` | `removeChatGroupMembers` |
| `PUT` | `/2/chat/conversations/{id}/message_ttl` | `updateChatConversationMessageTtl` |
| `POST` | `/2/chat/conversations/{id}/message_ttl/remove` | `deleteChatConversationMessageTtl` |
| `POST` | `/2/chat/conversations/{id}/messages` | `sendChatMessage` |
| `POST` | `/2/chat/conversations/{id}/messages/delete` | `deleteChatMessages` |
| `POST` | `/2/chat/conversations/{id}/mute` | `muteChatConversation` |
| `GET` | `/2/chat/conversations/{id}/pinned_messages` | `getChatConversationPinnedMessages` |
| `POST` | `/2/chat/conversations/{id}/read` | `markChatConversationRead` |
| `PUT` | `/2/chat/conversations/{id}/screen_capture` | `updateChatConversationScreenCapture` |
| `POST` | `/2/chat/conversations/{id}/typing` | `sendChatTypingIndicator` |
| `POST` | `/2/chat/conversations/{id}/unarchive` | `unarchiveChatConversation` |
| `POST` | `/2/chat/conversations/{id}/unmute` | `unmuteChatConversation` |
| `POST` | `/2/chat/conversations/{id}/unread` | `markChatConversationUnread` |
| `POST` | `/2/chat/media/upload/initialize` | `chatMediaUploadInitialize` |
| `POST` | `/2/chat/media/upload/{id}/append` | `chatMediaUploadAppend` |
| `POST` | `/2/chat/media/upload/{id}/finalize` | `chatMediaUploadFinalize` |
| `GET` | `/2/chat/media/{id}/{media_hash_key}` | `chatMediaDownload` |
| `GET` | `/2/chat/message_requests` | `getChatMessageRequests` |
| `GET` | `/2/chat/message_requests/{id}` | `getChatMessageRequest` |
| `POST` | `/2/chat/message_requests/{id}/accept` | `acceptChatMessageRequest` |
| `GET` | `/2/chat/settings` | `getChatSettings` |
| `PUT` | `/2/chat/settings` | `updateChatSettings` |
| `POST` | `/2/users/{id}/public_keys` | `addUserPublicKey` |

## Communities

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/communities/search` | `searchCommunities` |
| `GET` | `/2/communities/{id}` | `getCommunitiesById` |

## Community Notes

| Method | Path | Operation |
| --- | --- | --- |
| `POST` | `/2/notes` | `createCommunityNotes` |
| `POST` | `/2/notes/evaluate` | `evaluateCommunityNotes` |
| `GET` | `/2/notes/quota` | `getCommunityNotesQuota` |
| `GET` | `/2/notes/search/notes_written` | `searchCommunityNotesWritten` |
| `GET` | `/2/notes/search/posts_eligible_for_notes` | `searchEligiblePosts` |
| `DELETE` | `/2/notes/{id}` | `deleteCommunityNotes` |

## Compliance

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/compliance/jobs` | `getComplianceJobs` |
| `POST` | `/2/compliance/jobs` | `createComplianceJobs` |
| `DELETE` | `/2/compliance/jobs/{id}` | `deleteComplianceJobsById` |
| `GET` | `/2/compliance/jobs/{id}` | `getComplianceJobsById` |
| `GET` | `/2/compliance/jobs/{id}/download` | `downloadComplianceJobResults` |
| `PUT` | `/2/compliance/jobs/{id}/upload` | `uploadComplianceJobSubmission` |

## Connections

| Method | Path | Operation |
| --- | --- | --- |
| `DELETE` | `/2/connections` | `deleteConnectionsByUuids` |
| `GET` | `/2/connections` | `getConnectionHistory` |
| `DELETE` | `/2/connections/all` | `deleteAllConnections` |
| `DELETE` | `/2/connections/{endpoint_id}` | `deleteConnectionsByEndpoint` |

## Direct Messages

| Method | Path | Operation |
| --- | --- | --- |
| `POST` | `/2/dm_conversations` | `createDirectMessagesConversation` |
| `GET` | `/2/dm_conversations/media/{dm_id}/{media_id}/{resource_id}` | `dmConversationsMediaDownload` |
| `GET` | `/2/dm_conversations/with/{participant_id}/dm_events` | `getDirectMessagesEventsByParticipantId` |
| `POST` | `/2/dm_conversations/with/{participant_id}/messages` | `createDirectMessagesByParticipantId` |
| `POST` | `/2/dm_conversations/{dm_conversation_id}/messages` | `createDirectMessagesByConversationId` |
| `GET` | `/2/dm_conversations/{id}/dm_events` | `getDirectMessagesEventsByConversationId` |
| `GET` | `/2/dm_events` | `getDirectMessagesEvents` |
| `DELETE` | `/2/dm_events/{event_id}` | `deleteDirectMessagesEvents` |
| `GET` | `/2/dm_events/{event_id}` | `getDirectMessagesEventsById` |

## General

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/openapi.json` | `getOpenApiSpec` |

## Lists

| Method | Path | Operation |
| --- | --- | --- |
| `POST` | `/2/lists` | `createLists` |
| `DELETE` | `/2/lists/{id}` | `deleteLists` |
| `GET` | `/2/lists/{id}` | `getListsById` |
| `PUT` | `/2/lists/{id}` | `updateLists` |
| `GET` | `/2/lists/{id}/followers` | `getListsFollowers` |
| `GET` | `/2/lists/{id}/members` | `getListsMembers` |
| `POST` | `/2/lists/{id}/members` | `addListsMember` |
| `DELETE` | `/2/lists/{id}/members/{user_id}` | `removeListsMemberByUserId` |
| `GET` | `/2/lists/{id}/tweets` | `getListsPosts` |

## Media

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/media` | `getMediaByMediaKeys` |
| `POST` | `/2/media/amplify/posts` | `addPostToAmplifyPrograms` |
| `GET` | `/2/media/amplify/programs` | `getAmplifyPrograms` |
| `GET` | `/2/media/amplify/programs/{program_id}` | `getAmplifyProgram` |
| `GET` | `/2/media/amplify/programs/{program_id}/posts` | `getAmplifyProgramPosts` |
| `GET` | `/2/media/analytics` | `getMediaAnalytics` |
| `POST` | `/2/media/library` | `addMediaToLibrary` |
| `GET` | `/2/media/library/categories` | `getMediaLibraryCategories` |
| `DELETE` | `/2/media/library/{media_key}` | `removeMediaFromLibrary` |
| `PUT` | `/2/media/library/{media_key}` | `updateMediaInLibrary` |
| `POST` | `/2/media/metadata` | `createMediaMetadata` |
| `DELETE` | `/2/media/subtitles` | `deleteMediaSubtitles` |
| `POST` | `/2/media/subtitles` | `createMediaSubtitles` |
| `GET` | `/2/media/upload` | `getMediaUploadStatus` |
| `POST` | `/2/media/upload` | `mediaUpload` |
| `POST` | `/2/media/upload/initialize` | `initializeMediaUpload` |
| `POST` | `/2/media/upload/{id}/append` | `appendMediaUpload` |
| `POST` | `/2/media/upload/{id}/finalize` | `finalizeMediaUpload` |
| `GET` | `/2/media/{media_key}` | `getMediaByMediaKey` |

## News

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/news/search` | `searchNews` |
| `GET` | `/2/news/{id}` | `getNews` |

## Posts

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/posts/drafts` | `getPostDrafts` |
| `POST` | `/2/posts/drafts` | `createPostDraft` |
| `DELETE` | `/2/posts/drafts/{id}` | `deletePostDraft` |
| `GET` | `/2/tweets` | `getPostsByIds` |
| `POST` | `/2/tweets` | `createPosts` |
| `GET` | `/2/tweets/analytics` | `getPostsAnalytics` |
| `GET` | `/2/tweets/counts/all` | `getPostsCountsAll` |
| `GET` | `/2/tweets/counts/recent` | `getPostsCountsRecent` |
| `GET` | `/2/tweets/search/all` | `searchPostsAll` |
| `GET` | `/2/tweets/search/recent` | `searchPostsRecent` |
| `DELETE` | `/2/tweets/{id}` | `deletePosts` |
| `GET` | `/2/tweets/{id}` | `getPostsById` |
| `GET` | `/2/tweets/{id}/liking_users` | `getPostsLikingUsers` |
| `GET` | `/2/tweets/{id}/quote_tweets` | `getPostsQuotedPosts` |
| `GET` | `/2/tweets/{id}/retweeted_by` | `getPostsRepostedBy` |
| `GET` | `/2/tweets/{id}/retweets` | `getPostsReposts` |
| `PUT` | `/2/tweets/{tweet_id}/hidden` | `hidePostsReply` |

## Spaces

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/spaces` | `getSpacesByIds` |
| `GET` | `/2/spaces/by/creator_ids` | `getSpacesByCreatorIds` |
| `GET` | `/2/spaces/search` | `searchSpaces` |
| `GET` | `/2/spaces/{id}` | `getSpacesById` |
| `GET` | `/2/spaces/{id}/buyers` | `getSpacesBuyers` |
| `GET` | `/2/spaces/{id}/tweets` | `getSpacesPosts` |

## Stream

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/activity/stream` | `activityStream` |
| `GET` | `/2/likes/compliance/stream` | `streamLikesCompliance` |
| `GET` | `/2/likes/firehose/stream` | `streamLikesFirehose` |
| `GET` | `/2/likes/sample10/stream` | `streamLikesSample10` |
| `GET` | `/2/tweets/compliance/stream` | `streamPostsCompliance` |
| `GET` | `/2/tweets/firehose/stream` | `streamPostsFirehose` |
| `GET` | `/2/tweets/firehose/stream/lang/en` | `streamPostsFirehoseEn` |
| `GET` | `/2/tweets/firehose/stream/lang/ja` | `streamPostsFirehoseJa` |
| `GET` | `/2/tweets/firehose/stream/lang/ko` | `streamPostsFirehoseKo` |
| `GET` | `/2/tweets/firehose/stream/lang/pt` | `streamPostsFirehosePt` |
| `GET` | `/2/tweets/label/stream` | `streamLabelsCompliance` |
| `GET` | `/2/tweets/sample/stream` | `streamPostsSample` |
| `GET` | `/2/tweets/sample10/stream` | `streamPostsSample10` |
| `GET` | `/2/tweets/search/stream` | `streamPosts` |
| `GET` | `/2/tweets/search/stream/rules` | `getRules` |
| `POST` | `/2/tweets/search/stream/rules` | `updateRules` |
| `GET` | `/2/tweets/search/stream/rules/counts` | `getRuleCounts` |
| `GET` | `/2/users/compliance/stream` | `streamUsersCompliance` |

## Trends

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/trends/by/woeid/{woeid}` | `getTrendsByWoeid` |
| `GET` | `/2/trends/locations` | `getTrendsLocations` |
| `GET` | `/2/users/personalized_trends` | `getTrendsPersonalizedTrends` |

## Usage

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/usage/credits` | `getUsageCredits` |
| `GET` | `/2/usage/tweets` | `getUsage` |

## Users

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/users` | `getUsersByIds` |
| `GET` | `/2/users/by` | `getUsersByUsernames` |
| `GET` | `/2/users/by/username/{username}` | `getUsersByUsername` |
| `GET` | `/2/users/me` | `getUsersMe` |
| `GET` | `/2/users/me/followers` | `getUsersMeFollowers` |
| `GET` | `/2/users/me/following` | `getUsersMeFollowing` |
| `GET` | `/2/users/public_keys` | `getUsersPublicKeys` |
| `GET` | `/2/users/reposts_of_me` | `getUsersRepostsOfMe` |
| `GET` | `/2/users/search` | `searchUsers` |
| `GET` | `/2/users/{id}` | `getUsersById` |
| `GET` | `/2/users/{id}/affiliates` | `getUsersAffiliates` |
| `GET` | `/2/users/{id}/blocking` | `getUsersBlocking` |
| `POST` | `/2/users/{id}/blocking` | `usersIdBlock` |
| `GET` | `/2/users/{id}/bookmarks` | `getUsersBookmarks` |
| `POST` | `/2/users/{id}/bookmarks` | `createUsersBookmark` |
| `GET` | `/2/users/{id}/bookmarks/folders` | `getUsersBookmarkFolders` |
| `POST` | `/2/users/{id}/bookmarks/folders` | `createUsersBookmarkFolder` |
| `GET` | `/2/users/{id}/bookmarks/folders/{folder_id}` | `getUsersBookmarksByFolderId` |
| `DELETE` | `/2/users/{id}/bookmarks/{tweet_id}` | `deleteUsersBookmark` |
| `POST` | `/2/users/{id}/dm/block` | `blockUsersDms` |
| `POST` | `/2/users/{id}/dm/unblock` | `unblockUsersDms` |
| `GET` | `/2/users/{id}/followed_lists` | `getUsersFollowedLists` |
| `POST` | `/2/users/{id}/followed_lists` | `followList` |
| `DELETE` | `/2/users/{id}/followed_lists/{list_id}` | `unfollowList` |
| `GET` | `/2/users/{id}/followers` | `getUsersFollowers` |
| `GET` | `/2/users/{id}/following` | `getUsersFollowing` |
| `POST` | `/2/users/{id}/following` | `followUser` |
| `GET` | `/2/users/{id}/liked_tweets` | `getUsersLikedPosts` |
| `POST` | `/2/users/{id}/likes` | `likePost` |
| `DELETE` | `/2/users/{id}/likes/{tweet_id}` | `unlikePost` |
| `GET` | `/2/users/{id}/list_memberships` | `getUsersListMemberships` |
| `GET` | `/2/users/{id}/mentions` | `getUsersMentions` |
| `GET` | `/2/users/{id}/muting` | `getUsersMuting` |
| `POST` | `/2/users/{id}/muting` | `muteUser` |
| `GET` | `/2/users/{id}/owned_lists` | `getUsersOwnedLists` |
| `GET` | `/2/users/{id}/pinned_lists` | `getUsersPinnedLists` |
| `POST` | `/2/users/{id}/pinned_lists` | `pinList` |
| `DELETE` | `/2/users/{id}/pinned_lists/{list_id}` | `unpinList` |
| `GET` | `/2/users/{id}/public_keys` | `getUsersPublicKey` |
| `POST` | `/2/users/{id}/retweets` | `repostPost` |
| `DELETE` | `/2/users/{id}/retweets/{source_tweet_id}` | `unrepostPost` |
| `GET` | `/2/users/{id}/timelines/reverse_chronological` | `getUsersTimeline` |
| `GET` | `/2/users/{id}/tweets` | `getUsersPosts` |
| `DELETE` | `/2/users/{source_user_id}/blocking/{target_user_id}` | `usersIdUnblock` |
| `DELETE` | `/2/users/{source_user_id}/following/{target_user_id}` | `unfollowUser` |
| `DELETE` | `/2/users/{source_user_id}/muting/{target_user_id}` | `unmuteUser` |

## Webhooks

| Method | Path | Operation |
| --- | --- | --- |
| `GET` | `/2/tweets/search/webhooks` | `getWebhooksStreamLinks` |
| `DELETE` | `/2/tweets/search/webhooks/{webhook_id}` | `deleteWebhooksStreamLink` |
| `POST` | `/2/tweets/search/webhooks/{webhook_id}` | `createWebhooksStreamLink` |
| `GET` | `/2/webhooks` | `getWebhooks` |
| `POST` | `/2/webhooks` | `createWebhooks` |
| `POST` | `/2/webhooks/replay` | `createWebhookReplayJob` |
| `DELETE` | `/2/webhooks/{webhook_id}` | `deleteWebhooks` |
| `PUT` | `/2/webhooks/{webhook_id}` | `validateWebhooks` |

## Legacy compatibility surface

These retired v1.1 and OAuth 1.0a endpoints are inventoried separately because current social-manager repositories still use them.

| Method | Path | Use |
| --- | --- | --- |
| `POST` | `/oauth/request_token` | OAuth 1.0a request token |
| `GET` | `/oauth/authorize` | OAuth 1.0a user authorization |
| `GET` | `/oauth/authenticate` | OAuth 1.0a user authentication |
| `POST` | `/oauth/access_token` | OAuth 1.0a access token exchange |
| `POST` | `/1.1/media/upload.json` | simple and chunked media upload |
| `GET` | `/1.1/media/upload.json` | chunked upload status |
| `POST` | `/1.1/media/metadata/create.json` | media alt text |
| `POST` | `/1.1/statuses/update.json` | create post |
| `POST` | `/1.1/statuses/destroy/{id}.json` | delete post |
| `GET` | `/1.1/statuses/user_timeline.json` | user timeline |
| `GET` | `/1.1/statuses/home_timeline.json` | home timeline |
| `GET` | `/1.1/statuses/mentions_timeline.json` | mention timeline |
| `GET` | `/1.1/account/verify_credentials.json` | authenticated account lookup |
| `GET` | `/1.1/users/show.json` | user lookup |
| `POST` | `/1.1/favorites/create.json` | like post |
| `POST` | `/1.1/favorites/destroy.json` | unlike post |
| `POST` | `/1.1/statuses/retweet/{id}.json` | repost post |
| `POST` | `/1.1/statuses/unretweet/{id}.json` | undo repost |
| `POST` | `/1.1/friendships/create.json` | follow user |
| `POST` | `/1.1/friendships/destroy.json` | unfollow user |
