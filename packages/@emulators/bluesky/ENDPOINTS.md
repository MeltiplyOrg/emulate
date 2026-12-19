# Bluesky AT Protocol endpoint inventory

Generated from the public `com.atproto` lexicons in bluesky-social/atproto commit `c359beb45a1565b88ccae524c5ba6215e45d2bff` and the `app.bsky`, `chat.bsky`, and `tools.ozone` lexicons in bluesky-social/bsky commit `54361bce6296160fee0f836b992013e9cdf40b75`.

This inventory is the implementation checklist for the emulator. Implemented routes cover the session, repository, media, publishing, reading, graph, notification, and video surface used by social-management integrations. Deferred routes return `XRPCNotSupported` when they are not registered.

Inventory total: 298 XRPC methods. Implemented: 39. Deferred: 259.

## `app.bsky.actor`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.actor.getPreferences` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.actor.getProfile` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.actor.getProfiles` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.actor.getSuggestions` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/app.bsky.actor.putPreferences` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.actor.searchActors` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.actor.searchActorsTypeahead` | Implemented | Local stateful emulation |

## `app.bsky.ageassurance`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/app.bsky.ageassurance.begin` | Deferred | Age assurance is deferred |
| `GET` | `/xrpc/app.bsky.ageassurance.getConfig` | Deferred | Age assurance is deferred |
| `GET` | `/xrpc/app.bsky.ageassurance.getState` | Deferred | Age assurance is deferred |

## `app.bsky.bookmark`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/app.bsky.bookmark.createBookmark` | Deferred | Bookmark service state is deferred |
| `POST` | `/xrpc/app.bsky.bookmark.deleteBookmark` | Deferred | Bookmark service state is deferred |
| `GET` | `/xrpc/app.bsky.bookmark.getBookmarks` | Deferred | Bookmark service state is deferred |

## `app.bsky.contact`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/app.bsky.contact.dismissMatch` | Deferred | Contact matching is deferred |
| `GET` | `/xrpc/app.bsky.contact.getMatches` | Deferred | Contact matching is deferred |
| `GET` | `/xrpc/app.bsky.contact.getSyncStatus` | Deferred | Contact matching is deferred |
| `POST` | `/xrpc/app.bsky.contact.importContacts` | Deferred | Contact matching is deferred |
| `POST` | `/xrpc/app.bsky.contact.removeData` | Deferred | Contact matching is deferred |
| `POST` | `/xrpc/app.bsky.contact.sendNotification` | Deferred | Contact matching is deferred |
| `POST` | `/xrpc/app.bsky.contact.startPhoneVerification` | Deferred | Contact matching is deferred |
| `POST` | `/xrpc/app.bsky.contact.verifyPhone` | Deferred | Contact matching is deferred |

## `app.bsky.draft`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/app.bsky.draft.createDraft` | Deferred | Draft synchronization is deferred |
| `POST` | `/xrpc/app.bsky.draft.deleteDraft` | Deferred | Draft synchronization is deferred |
| `GET` | `/xrpc/app.bsky.draft.getDrafts` | Deferred | Draft synchronization is deferred |
| `POST` | `/xrpc/app.bsky.draft.updateDraft` | Deferred | Draft synchronization is deferred |

## `app.bsky.embed`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.embed.getEmbedExternalView` | Deferred | Deferred outside the local social-management emulation scope |

## `app.bsky.feed`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.feed.describeFeedGenerator` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getActorFeeds` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getActorLikes` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getAuthorFeed` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getFeed` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getFeedGenerator` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getFeedGenerators` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getFeedSkeleton` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getLikes` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getListFeed` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getPostThread` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getPostVersions` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getPosts` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getQuotes` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getRepostedBy` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.getSuggestedFeeds` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.getTimeline` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.searchPosts` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.feed.searchPostsV2` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `GET` | `/xrpc/app.bsky.feed.searchTopics` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |
| `POST` | `/xrpc/app.bsky.feed.sendInteractions` | Deferred | Additional feed, threadgate, generator, and interaction reads are deferred |

## `app.bsky.graph`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.graph.getActorStarterPacks` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getBlocks` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getFollowers` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.graph.getFollows` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.graph.getKnownFollowers` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getList` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getListBlocks` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getListMutes` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getLists` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getListsWithMembership` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getMutes` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getRelationships` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getStarterPack` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getStarterPacks` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getStarterPacksWithMembership` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.getSuggestedFollowsByActor` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.muteActor` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.muteActorList` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.muteThread` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.searchStarterPacks` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `GET` | `/xrpc/app.bsky.graph.searchStarterPacksV2` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.unmuteActor` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.unmuteActorList` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |
| `POST` | `/xrpc/app.bsky.graph.unmuteThread` | Deferred | Additional graph relationships, lists, starter packs, and verification state are deferred |

## `app.bsky.labeler`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.labeler.getServices` | Deferred | Labeler services are deferred |

## `app.bsky.notification`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.notification.getGroupedNotifications` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `GET` | `/xrpc/app.bsky.notification.getPreferences` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `GET` | `/xrpc/app.bsky.notification.getUnreadCount` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.notification.listActivitySubscriptions` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `GET` | `/xrpc/app.bsky.notification.listNotifications` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/app.bsky.notification.putActivitySubscription` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `POST` | `/xrpc/app.bsky.notification.putPreferences` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `POST` | `/xrpc/app.bsky.notification.putPreferencesV2` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `POST` | `/xrpc/app.bsky.notification.registerPush` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `POST` | `/xrpc/app.bsky.notification.unregisterPush` | Deferred | Additional notification preference and activity subscription surfaces are deferred |
| `POST` | `/xrpc/app.bsky.notification.updateSeen` | Implemented | Local stateful emulation |

## `app.bsky.unspecced`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/app.bsky.unspecced.getAgeAssuranceState` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereActivityRecommendations` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereApps` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereExploreArticleRecommendations` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereExplorePublicationRecommendations` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereExploreTab` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereRecommendations` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereRecommendedActivity` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereRecordView` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `POST` | `/xrpc/app.bsky.unspecced.getAtmosphereRecordViews` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getAtmosphereTimelineV2` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getConfig` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getOnboardingSuggestedStarterPacks` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getOnboardingSuggestedStarterPacksSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getOnboardingSuggestedUsersSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getPopularFeedGenerators` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getPostThreadOtherV2` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getPostThreadV2` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedFeeds` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedFeedsSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedOnboardingUsers` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedStarterPacks` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedStarterPacksSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsers` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForDiscover` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForDiscoverSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForExplore` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForExploreSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForSeeMore` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersForSeeMoreSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestedUsersSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getSuggestionsSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getTaggedSuggestions` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getTrendingTopics` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getTrends` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.getTrendsSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `POST` | `/xrpc/app.bsky.unspecced.initAgeAssurance` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.searchActorsSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.searchPostsSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |
| `GET` | `/xrpc/app.bsky.unspecced.searchStarterPacksSkeleton` | Deferred | Unspecced discovery and recommendation surfaces are deferred |

## `app.bsky.video`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/app.bsky.video.abortUpload` | Deferred | Multipart video upload sessions are deferred |
| `POST` | `/xrpc/app.bsky.video.finishUpload` | Deferred | Multipart video upload sessions are deferred |
| `GET` | `/xrpc/app.bsky.video.getJobStatus` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.video.getUploadLimits` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/app.bsky.video.getUploadStatus` | Deferred | Multipart video upload sessions are deferred |
| `POST` | `/xrpc/app.bsky.video.startUpload` | Deferred | Multipart video upload sessions are deferred |
| `POST` | `/xrpc/app.bsky.video.uploadPart` | Deferred | Multipart video upload sessions are deferred |
| `POST` | `/xrpc/app.bsky.video.uploadVideo` | Implemented | Local stateful emulation |

## `chat.bsky.actor`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/chat.bsky.actor.deleteAccount` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.actor.exportAccountData` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.actor.getStatus` | Deferred | Direct messages and chat moderation are deferred |

## `chat.bsky.convo`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/chat.bsky.convo.acceptConvo` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.addReaction` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.deleteMessageForSelf` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getConvo` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getConvoAvailability` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getConvoForMembers` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getConvoMembers` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getLog` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getMessages` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.getUnreadCounts` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.leaveConvo` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.listConvoRequests` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.convo.listConvos` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.lockConvo` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.muteConvo` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.removeReaction` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.sendMessage` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.sendMessageBatch` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.unlockConvo` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.unmuteConvo` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.updateAllRead` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.convo.updateRead` | Deferred | Direct messages and chat moderation are deferred |

## `chat.bsky.group`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/chat.bsky.group.addMembers` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.approveJoinRequest` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.createGroup` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.createJoinLink` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.disableJoinLink` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.editGroup` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.editJoinLink` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.enableJoinLink` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.group.getJoinLinkPreviews` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.group.listJoinRequests` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.group.listMutualGroups` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.rejectJoinRequest` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.removeMembers` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.requestJoin` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.updateJoinRequestsRead` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.group.withdrawJoinRequest` | Deferred | Direct messages and chat moderation are deferred |

## `chat.bsky.moderation`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/chat.bsky.moderation.getActorMetadata` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.moderation.getConvo` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.moderation.getConvoMembers` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.moderation.getConvos` | Deferred | Direct messages and chat moderation are deferred |
| `GET` | `/xrpc/chat.bsky.moderation.getMessageContext` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.moderation.updateActorAccess` | Deferred | Direct messages and chat moderation are deferred |

## `chat.bsky.notification`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/chat.bsky.notification.getPreferences` | Deferred | Direct messages and chat moderation are deferred |
| `POST` | `/xrpc/chat.bsky.notification.putPreferences` | Deferred | Direct messages and chat moderation are deferred |

## `com.atproto.admin`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.admin.deleteAccount` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.disableAccountInvites` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.disableInviteCodes` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.enableAccountInvites` | Deferred | Moderation administration is deferred |
| `GET` | `/xrpc/com.atproto.admin.getAccountInfo` | Deferred | Moderation administration is deferred |
| `GET` | `/xrpc/com.atproto.admin.getAccountInfos` | Deferred | Moderation administration is deferred |
| `GET` | `/xrpc/com.atproto.admin.getInviteCodes` | Deferred | Moderation administration is deferred |
| `GET` | `/xrpc/com.atproto.admin.getSubjectStatus` | Deferred | Moderation administration is deferred |
| `GET` | `/xrpc/com.atproto.admin.searchAccounts` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.sendEmail` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.updateAccountEmail` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.updateAccountHandle` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.updateAccountPassword` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.updateAccountSigningKey` | Deferred | Moderation administration is deferred |
| `POST` | `/xrpc/com.atproto.admin.updateSubjectStatus` | Deferred | Moderation administration is deferred |

## `com.atproto.identity`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.identity.getRecommendedDidCredentials` | Deferred | PLC and DID mutation are deferred |
| `POST` | `/xrpc/com.atproto.identity.refreshIdentity` | Deferred | PLC and DID mutation are deferred |
| `POST` | `/xrpc/com.atproto.identity.requestPlcOperationSignature` | Deferred | PLC and DID mutation are deferred |
| `GET` | `/xrpc/com.atproto.identity.resolveDid` | Deferred | PLC and DID mutation are deferred |
| `GET` | `/xrpc/com.atproto.identity.resolveHandle` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.identity.resolveIdentity` | Deferred | PLC and DID mutation are deferred |
| `POST` | `/xrpc/com.atproto.identity.signPlcOperation` | Deferred | PLC and DID mutation are deferred |
| `POST` | `/xrpc/com.atproto.identity.submitPlcOperation` | Deferred | PLC and DID mutation are deferred |
| `POST` | `/xrpc/com.atproto.identity.updateHandle` | Deferred | PLC and DID mutation are deferred |

## `com.atproto.label`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.label.queryLabels` | Deferred | Moderation and labeling infrastructure is deferred |

## `com.atproto.lexicon`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.lexicon.resolveLexicon` | Deferred | Lexicon resolution is deferred |

## `com.atproto.managedspace`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.managedspace.checkAccess` | Deferred | AT Protocol spaces are deferred |

## `com.atproto.memberspace`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.memberspace.listMembers` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.memberspace.putMembers` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.memberspace.removeMembers` | Deferred | AT Protocol spaces are deferred |

## `com.atproto.moderation`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.moderation.createReport` | Deferred | Moderation and labeling infrastructure is deferred |

## `com.atproto.repo`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.repo.applyWrites` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.repo.createRecord` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.repo.deleteRecord` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.repo.describeRepo` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.repo.getRecord` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.repo.importRepo` | Deferred | Repository import and repair surfaces are deferred |
| `GET` | `/xrpc/com.atproto.repo.listMissingBlobs` | Deferred | Repository import and repair surfaces are deferred |
| `GET` | `/xrpc/com.atproto.repo.listRecords` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.repo.putRecord` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.repo.uploadBlob` | Implemented | Local stateful emulation |

## `com.atproto.server`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.server.activateAccount` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `GET` | `/xrpc/com.atproto.server.checkAccountStatus` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.confirmEmail` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.createAccount` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.createAppPassword` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.createInviteCode` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.createInviteCodes` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.createSession` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.server.deactivateAccount` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.deleteAccount` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.deleteSession` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.server.describeServer` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.server.getAccountInviteCodes` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `GET` | `/xrpc/com.atproto.server.getServiceAuth` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.server.getSession` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.server.listAppPasswords` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.refreshSession` | Implemented | Local stateful emulation |
| `POST` | `/xrpc/com.atproto.server.requestAccountDelete` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.requestEmailConfirmation` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.requestEmailUpdate` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.requestPasswordReset` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.reserveKemKey` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.reserveSigningKey` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.resetPassword` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.revokeAppPassword` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |
| `POST` | `/xrpc/com.atproto.server.updateEmail` | Deferred | Account lifecycle, invites, email, and app-password administration are deferred |

## `com.atproto.space`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.space.applyWrites` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.authorizeSpaceSync` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.clearRecords` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.confirmRegistration` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.createRecord` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.createSpace` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.deleteRecord` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.deleteSpace` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.exportSpaceMeta` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getBlob` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getDelegationToken` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getLatestCommit` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getRecord` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getRepo` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.getSpace` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.importRepo` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.importSpaceMeta` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.listBlobs` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.listRecords` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.listRepoOps` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.listSpaces` | Deferred | AT Protocol spaces are deferred |
| `GET` | `/xrpc/com.atproto.space.listWriters` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.notifyCredentialsRevoked` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.notifyRepoUpdate` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.notifySpaceUpdate` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.putRecord` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.removeWriter` | Deferred | AT Protocol spaces are deferred |
| `POST` | `/xrpc/com.atproto.space.updateSpace` | Deferred | AT Protocol spaces are deferred |

## `com.atproto.sync`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/xrpc/com.atproto.sync.getBlob` | Implemented | Local stateful emulation |
| `GET` | `/xrpc/com.atproto.sync.getBlocks` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getCheckout` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getHead` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getHostStatus` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getLatestCommit` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getRecord` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getRepo` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.getRepoStatus` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.listBlobs` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.listHosts` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.listRepos` | Deferred | Repository export, firehose, and synchronization are deferred |
| `GET` | `/xrpc/com.atproto.sync.listReposByCollection` | Deferred | Repository export, firehose, and synchronization are deferred |
| `POST` | `/xrpc/com.atproto.sync.notifyOfUpdate` | Deferred | Repository export, firehose, and synchronization are deferred |
| `POST` | `/xrpc/com.atproto.sync.requestCrawl` | Deferred | Repository export, firehose, and synchronization are deferred |

## `com.atproto.temp`

| Method | XRPC method | Status | Notes |
| --- | --- | --- | --- |
| `POST` | `/xrpc/com.atproto.temp.addReservedHandle` | Deferred | Moderation and labeling infrastructure is deferred |
| `GET` | `/xrpc/com.atproto.temp.checkHandleAvailability` | Deferred | Moderation and labeling infrastructure is deferred |
| `GET` | `/xrpc/com.atproto.temp.checkSignupQueue` | Deferred | Moderation and labeling infrastructure is deferred |
| `GET` | `/xrpc/com.atproto.temp.dereferenceScope` | Deferred | Moderation and labeling infrastructure is deferred |
| `GET` | `/xrpc/com.atproto.temp.fetchLabels` | Deferred | Moderation and labeling infrastructure is deferred |
| `POST` | `/xrpc/com.atproto.temp.requestPhoneVerification` | Deferred | Moderation and labeling infrastructure is deferred |
| `POST` | `/xrpc/com.atproto.temp.revokeAccountCredentials` | Deferred | Moderation and labeling infrastructure is deferred |
