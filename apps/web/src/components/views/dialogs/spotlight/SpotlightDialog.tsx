/*
Copyright 2024 New Vector Ltd.
Copyright 2021-2023 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { type WebSearch as WebSearchEvent } from "@matrix-org/analytics-events/types/typescript/WebSearch";
import { capitalize, sum } from "lodash";
import {
    type HierarchyRoom,
    type IPublicRoomsChunkRoom,
    JoinRule,
    type MatrixClient,
    type Room,
    RoomMember,
    type RoomType,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { normalize } from "matrix-js-sdk/src/utils";
import React, {
    type ChangeEvent,
    type JSX,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { copyPlainTextToClipboard, sanitizeHtml } from "@element-hq/element-web-shared-utils";
import { humanizeTime } from "@element-hq/web-shared-components";
import {
    ChatIcon,
    RoomIcon,
    SpaceIcon,
    UserProfileIcon,
    HomeIcon,
    GroupIcon,
    CloseIcon,
    LinkIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";

import { KeyBindingAction } from "../../../../accessibility/KeyboardShortcuts";
import {
    findNextSiblingElement,
    RovingStateActionType,
    RovingTabIndexContext,
    RovingTabIndexProvider,
} from "../../../../accessibility/RovingTabIndex";
import { mediaFromMxc } from "../../../../customisations/Media";
import { Action } from "../../../../dispatcher/actions";
import defaultDispatcher from "../../../../dispatcher/dispatcher";
import { type ViewRoomPayload } from "../../../../dispatcher/payloads/ViewRoomPayload";
import { useDebouncedCallback } from "../../../../hooks/spotlight/useDebouncedCallback";
import { useMessageSearch } from "../../../../hooks/spotlight/useMessageSearch";
import { useRecentSearches } from "../../../../hooks/spotlight/useRecentSearches";
import {
    EMPTY_THREADS_INITIAL_LIMIT,
    type SpotlightThreadItem,
    useSpotlightThreads,
} from "../../../../hooks/spotlight/useSpotlightThreads";
import { type IProfileInfoOpts, useProfileInfo } from "../../../../hooks/useProfileInfo";
import { type IPublicRoomsOpts, usePublicRoomDirectory } from "../../../../hooks/usePublicRoomDirectory";
import { useSpaceResults } from "../../../../hooks/useSpaceResults";
import { type IUserDirectoryOpts, useUserDirectory } from "../../../../hooks/useUserDirectory";
import { getKeyBindingsManager } from "../../../../KeyBindingsManager";
import { _t } from "../../../../languageHandler";
import { MatrixClientPeg } from "../../../../MatrixClientPeg";
import { PosthogAnalytics } from "../../../../PosthogAnalytics";
import { getCachedRoomIdForAlias } from "../../../../RoomAliasCache";
import { showStartChatInviteDialog } from "../../../../RoomInvite";
import { SettingLevel } from "../../../../settings/SettingLevel";
import SettingsStore from "../../../../settings/SettingsStore";
import { BreadcrumbsStore } from "../../../../stores/BreadcrumbsStore";
import { type RoomNotificationState } from "../../../../stores/notifications/RoomNotificationState";
import { RoomNotificationStateStore } from "../../../../stores/notifications/RoomNotificationStateStore";
import { compareRoomsByRecency } from "../../../../utils/room/sortRoomsByRecency";
import { SDKContextClass } from "../../../../contexts/SDKContextClass";
import { getMetaSpaceName, MetaSpace } from "../../../../stores/spaces";
import { DirectoryMember, type Member, startDmOnFirstMessage } from "../../../../utils/direct-messages";
import DMRoomMap from "../../../../utils/DMRoomMap";
import { makeUserPermalink } from "../../../../utils/permalinks/Permalinks";
import { buildActivityScores, buildMemberScores, compareMembers } from "../../../../utils/SortMembers";
import BaseAvatar from "../../avatars/BaseAvatar";
import DecoratedRoomAvatar from "../../avatars/DecoratedRoomAvatar";
import { SearchResultAvatar } from "../../avatars/SearchResultAvatar";
import { NetworkDropdown } from "../../directory/NetworkDropdown";
import AccessibleButton, { type ButtonEvent } from "../../elements/AccessibleButton";
import Spinner from "../../elements/Spinner";
import { NotificationBadge } from "../../rooms/NotificationBadge/NotificationBadge";
import BaseDialog from "../BaseDialog";
import { Option } from "./Option";
import { MessageResultDetails } from "./MessageResultDetails";
import { PublicRoomResultDetails } from "./PublicRoomResultDetails";
import { RoomResultContextMenus } from "./RoomResultContextMenus";
import { RoomContextDetails } from "../../rooms/RoomContextDetails";
import { ThreadResultDetails } from "./ThreadResultDetails";
import { TooltipOption } from "./TooltipOption";
import { isLocalRoom } from "../../../../utils/localRoom/isLocalRoom";
import RoomAvatar from "../../avatars/RoomAvatar";
import { useFeatureEnabled } from "../../../../hooks/useSettings";
import { filterBoolean } from "../../../../utils/arrays";
import { transformSearchTerm } from "../../../../utils/SearchInput";
import { Filter } from "./Filter";
import { extractMessageSnippet, getRoomTypes, splitPublicDirectoryResults } from "./spotlightUtils";

const MAX_RECENT_SEARCHES = 10;
const SECTION_LIMIT = 50; // only show 50 results per section for performance reasons
const UNFILTERED_SECTION_LIMIT = 4;
const REMOTE_SEARCH_DEBOUNCE_MS = 250;
const AVATAR_SIZE = "24px";

interface IProps {
    initialText?: string;
    initialFilter?: Filter;
    onFinished(this: void): void;
}

function nodeIsForRecentlyViewed(node?: HTMLElement): boolean {
    return node?.id?.startsWith("mx_SpotlightDialog_button_recentlyViewed_") === true;
}

enum Section {
    People,
    Rooms,
    Spaces,
    Suggestions,
    PublicRoomsAndSpaces,
}

function filterToLabel(filter: Filter): string {
    switch (filter) {
        case Filter.People:
            return _t("common|people");
        case Filter.PublicRooms:
            return _t("spotlight_dialog|public_rooms_label");
        case Filter.PublicSpaces:
            return _t("spotlight_dialog|public_spaces_label");
        case Filter.Messages:
            return _t("spotlight_dialog|messages_label");
    }
}

function filterToIcon(filter: Filter): JSX.Element {
    switch (filter) {
        case Filter.People:
            return <UserProfileIcon />;
        case Filter.PublicRooms:
            return <RoomIcon />;
        case Filter.PublicSpaces:
            return <SpaceIcon />;
        case Filter.Messages:
            return <ChatIcon />;
    }
}

function metaspaceToIcon(key: MetaSpace): JSX.Element | undefined {
    switch (key) {
        case MetaSpace.Home:
            return <HomeIcon />;
        case MetaSpace.Orphans:
            return <RoomIcon />;
    }
}

interface IBaseResult {
    section: Section;
    filter: Filter[];
    query?: string[]; // extra fields to query match, stored as lowercase
}

interface IPublicRoomResult extends IBaseResult {
    publicRoom: IPublicRoomsChunkRoom;
}

interface IRoomResult extends IBaseResult {
    room: Room;
}

interface IMemberResult extends IBaseResult {
    member: Member | RoomMember;
    /**
     * If the result is from a filtered server API then we set true here to avoid locally culling it in our own filters
     */
    alreadyFiltered: boolean;
}

interface IResult extends IBaseResult {
    avatar: JSX.Element;
    name: string;
    description?: string;
    onClick?(this: void): void;
}

type Result = IRoomResult | IPublicRoomResult | IMemberResult | IResult;

const isRoomResult = (result: any): result is IRoomResult => !!result?.room;
const isPublicRoomResult = (result: any): result is IPublicRoomResult => !!result?.publicRoom;
const isMemberResult = (result: any): result is IMemberResult => !!result?.member;

const toPublicRoomResult = (publicRoom: IPublicRoomsChunkRoom): IPublicRoomResult => ({
    publicRoom,
    section: Section.PublicRoomsAndSpaces,
    filter: [Filter.PublicRooms, Filter.PublicSpaces],
    query: filterBoolean([
        publicRoom.room_id.toLowerCase(),
        publicRoom.canonical_alias?.toLowerCase(),
        publicRoom.name?.toLowerCase(),
        sanitizeHtml(publicRoom.topic?.toLowerCase() ?? "", { allowedTags: [] }),
        ...(publicRoom.aliases?.map((it) => it.toLowerCase()) || []),
    ]),
});

const toRoomResult = (room: Room): IRoomResult => {
    const myUserId = MatrixClientPeg.safeGet().getUserId();
    const otherUserId = DMRoomMap.shared().getUserIdForRoomId(room.roomId);

    if (otherUserId) {
        const otherMembers = room.getMembers().filter((it) => it.userId !== myUserId);
        const query = [
            ...otherMembers.map((it) => it.name.toLowerCase()),
            ...otherMembers.map((it) => it.userId.toLowerCase()),
        ].filter(Boolean);
        return {
            room,
            section: Section.People,
            filter: [Filter.People],
            query,
        };
    } else if (room.isSpaceRoom()) {
        return {
            room,
            section: Section.Spaces,
            filter: [],
        };
    } else {
        return {
            room,
            section: Section.Rooms,
            filter: [],
        };
    }
};

const toMemberResult = (member: Member | RoomMember, alreadyFiltered: boolean): IMemberResult => ({
    alreadyFiltered,
    member,
    section: Section.Suggestions,
    filter: [Filter.People],
    query: [member.userId.toLowerCase(), member.name.toLowerCase()].filter(Boolean),
});

export const useWebSearchMetrics = (numResults: number, queryLength: number, viaSpotlight: boolean): void => {
    useEffect(() => {
        if (!queryLength) return;

        // send metrics after a 1s debounce
        const timeoutId = window.setTimeout(() => {
            PosthogAnalytics.instance.trackEvent<WebSearchEvent>({
                eventName: "WebSearch",
                viaSpotlight,
                numResults,
                queryLength,
            });
        }, 1000);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [numResults, queryLength, viaSpotlight]);
};

const findVisibleRooms = (cli: MatrixClient, msc3946ProcessDynamicPredecessor: boolean): Room[] => {
    return cli.getVisibleRooms(msc3946ProcessDynamicPredecessor).filter((room) => {
        // Do not show local rooms
        if (isLocalRoom(room)) return false;

        // TODO we may want to put invites in their own list
        return room.getMyMembership() === KnownMembership.Join || room.getMyMembership() == KnownMembership.Invite;
    });
};

const findVisibleRoomMembers = (visibleRooms: Room[], cli: MatrixClient, filterDMs = true): RoomMember[] => {
    return Object.values(
        visibleRooms
            .filter((room) => !filterDMs || !DMRoomMap.shared().getUserIdForRoomId(room.roomId))
            .reduce(
                (members, room) => {
                    for (const member of room.getJoinedMembers()) {
                        members[member.userId] = member;
                    }
                    return members;
                },
                {} as Record<string, RoomMember>,
            ),
    ).filter((it) => it.userId !== cli.getUserId());
};

const roomAriaUnreadLabel = (room: Room, notification: RoomNotificationState): string | undefined => {
    if (notification.hasMentions) {
        return _t("a11y|n_unread_messages_mentions", {
            count: notification.count,
        });
    } else if (notification.hasUnreadCount) {
        return _t("a11y|n_unread_messages", {
            count: notification.count,
        });
    } else if (notification.isUnread) {
        return _t("a11y|unread_messages");
    } else {
        return undefined;
    }
};

const canAskToJoin = (joinRule?: JoinRule): boolean => {
    return SettingsStore.getValue("feature_ask_to_join") && JoinRule.Knock === joinRule;
};

interface IDirectoryOpts {
    limit: number;
    query: string;
}

const SpotlightDialog: React.FC<IProps> = ({ initialText = "", initialFilter = null, onFinished }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const cli = MatrixClientPeg.safeGet();
    const rovingContext = useContext(RovingTabIndexContext);
    const [query, _setQuery] = useState(initialText);
    const [recentSearches, clearRecentSearches] = useRecentSearches();
    const [filter, setFilterInternal] = useState<Filter | null>(initialFilter);
    const memberComparator = useMemo(() => {
        const activityScores = buildActivityScores(cli);
        const memberScores = buildMemberScores(cli);
        return compareMembers(activityScores, memberScores);
    }, [cli]);
    const msc3946ProcessDynamicPredecessor = useFeatureEnabled("feature_dynamic_room_predecessors");

    const ownInviteLink = makeUserPermalink(cli.getUserId()!);
    const [inviteLinkCopied, setInviteLinkCopied] = useState<boolean>(false);
    const trimmedQuery = useMemo(() => query.trim(), [query]);

    const [supportsSpaceFiltering, setSupportsSpaceFiltering] = useState(true); // assume it does until we find out it doesn't
    useEffect(() => {
        void cli
            .isVersionSupported("v1.4")
            .then((supported) => {
                return supported || cli.doesServerSupportUnstableFeature("org.matrix.msc3827.stable");
            })
            .then((supported) => {
                setSupportsSpaceFiltering(supported);
            });
    }, [cli]);

    const {
        loading: publicRoomsLoading,
        publicRooms,
        protocols,
        config,
        setConfig,
        search: searchPublicRooms,
        error: publicRoomsError,
    } = usePublicRoomDirectory();
    const {
        loading: peopleLoading,
        users: userDirectorySearchResults,
        error: peopleError,
        search: searchPeople,
    } = useUserDirectory();
    const { loading: profileLoading, profile, error: profileError, search: searchProfileInfo } = useProfileInfo();

    const publicDirectoryEnabled =
        filter === Filter.PublicRooms || filter === Filter.PublicSpaces || (filter === null && trimmedQuery.length > 0);
    const peopleSearchEnabled = filter === Filter.People || (filter === null && trimmedQuery.length > 0);
    const messageSearchEnabled = (filter === Filter.Messages || filter === null) && trimmedQuery.length > 0;
    const emptyThreadsEnabled = filter === null && trimmedQuery.length === 0;

    const [threadsExpanded, setThreadsExpanded] = useState(false);
    const { threads: spotlightThreads } = useSpotlightThreads(emptyThreadsEnabled);

    const {
        results: messageResults,
        highlights: messageHighlights,
        loading: messagesLoading,
        loadingMore: messagesLoadingMore,
        pending: messagePending,
        hasMore: messagesHasMore,
        error: messageError,
        loadMore: loadMoreMessages,
        isEncryptedRoomsOmitted,
        isSeshatIncomplete,
        hasSeshatError,
    } = useMessageSearch(trimmedQuery, messageSearchEnabled);

    const homeserverDomain = cli.getDomain();
    const effectiveDirectoryServer =
        config?.roomServer && config.roomServer !== homeserverDomain ? config.roomServer : "";
    const effectiveDirectoryInstance = config?.instanceId ?? "";
    const directoryEffectiveKey = `${effectiveDirectoryServer}:${effectiveDirectoryInstance}`;
    const directorySearchKey = publicDirectoryEnabled
        ? `${filter ?? "all"}:${trimmedQuery}:${directoryEffectiveKey}`
        : "";
    const peopleSearchKey = peopleSearchEnabled ? `${filter ?? "all"}:${trimmedQuery}` : "";
    const [completedDirectory, setCompletedDirectory] = useState<{ key: string; gen: number } | null>(null);
    const [completedPeople, setCompletedPeople] = useState<{ key: string; gen: number } | null>(null);
    const [completedProfile, setCompletedProfile] = useState<{ key: string; gen: number } | null>(null);
    const directoryReqIdRef = useRef(0);
    const peopleReqIdRef = useRef(0);
    const profileReqIdRef = useRef(0);

    const setFilter = useCallback((nextFilter: Filter | null) => {
        directoryReqIdRef.current += 1;
        peopleReqIdRef.current += 1;
        profileReqIdRef.current += 1;
        setCompletedDirectory(null);
        setCompletedPeople(null);
        setCompletedProfile(null);
        setFilterInternal(nextFilter);
        inputRef.current?.focus();
        scrollContainerRef.current?.scrollTo?.({ top: 0 });
    }, []);

    useEffect(() => {
        const dirRef = directoryReqIdRef;
        const pplRef = peopleReqIdRef;
        const profRef = profileReqIdRef;
        return () => {
            dirRef.current += 1;
            pplRef.current += 1;
            profRef.current += 1;
        };
    }, []);

    useEffect(() => {
        directoryReqIdRef.current += 1;
        setCompletedDirectory(null);
    }, [directorySearchKey]);

    useEffect(() => {
        peopleReqIdRef.current += 1;
        profileReqIdRef.current += 1;
        setCompletedPeople(null);
        setCompletedProfile(null);
    }, [peopleSearchKey]);

    const runPublicRoomsSearch = useCallback(
        async (opts: IPublicRoomsOpts) => {
            const reqId = ++directoryReqIdRef.current;
            const key = `${filter ?? "all"}:${opts.query ?? ""}:${directoryEffectiveKey}`;
            try {
                return await searchPublicRooms(opts);
            } finally {
                if (directoryReqIdRef.current === reqId) {
                    setCompletedDirectory({ key, gen: reqId });
                }
            }
        },
        [filter, directoryEffectiveKey, searchPublicRooms],
    );
    const runPeopleSearch = useCallback(
        async (opts: IUserDirectoryOpts) => {
            const reqId = ++peopleReqIdRef.current;
            const key = `${filter ?? "all"}:${opts.query ?? ""}`;
            try {
                return await searchPeople(opts);
            } finally {
                if (peopleReqIdRef.current === reqId) {
                    setCompletedPeople({ key, gen: reqId });
                }
            }
        },
        [filter, searchPeople],
    );
    const runProfileSearch = useCallback(
        async (opts: IProfileInfoOpts) => {
            const reqId = ++profileReqIdRef.current;
            const key = `${filter ?? "all"}:${opts.query ?? ""}`;
            try {
                return await searchProfileInfo(opts);
            } finally {
                if (profileReqIdRef.current === reqId) {
                    setCompletedProfile({ key, gen: reqId });
                }
            }
        },
        [filter, searchProfileInfo],
    );

    const searchParams: [IDirectoryOpts & { roomTypes: Set<RoomType | null> }] = useMemo(
        () => [
            {
                query: trimmedQuery,
                roomTypes: getRoomTypes(filter),
                limit: SECTION_LIMIT,
            },
        ],
        [trimmedQuery, filter],
    );
    useDebouncedCallback(
        publicDirectoryEnabled,
        runPublicRoomsSearch,
        searchParams,
        filter === null ? REMOTE_SEARCH_DEBOUNCE_MS : undefined,
        directoryEffectiveKey,
    );
    useDebouncedCallback(
        peopleSearchEnabled,
        runPeopleSearch,
        searchParams,
        filter === null ? REMOTE_SEARCH_DEBOUNCE_MS : undefined,
    );
    useDebouncedCallback(
        peopleSearchEnabled,
        runProfileSearch,
        searchParams,
        filter === null ? REMOTE_SEARCH_DEBOUNCE_MS : undefined,
    );

    const isDirectorySettledForCurrentKey = publicDirectoryEnabled && completedDirectory?.key === directorySearchKey;
    const isPeopleSettledForCurrentKey = peopleSearchEnabled && completedPeople?.key === peopleSearchKey;
    const isProfileSettledForCurrentKey = peopleSearchEnabled && completedProfile?.key === peopleSearchKey;

    const currentPublicRooms = useMemo(
        () => (isDirectorySettledForCurrentKey ? publicRooms : []),
        [isDirectorySettledForCurrentKey, publicRooms],
    );
    const currentPublicRoomsError = isDirectorySettledForCurrentKey ? publicRoomsError : undefined;
    const currentUserDirectoryResults = useMemo(
        () => (isPeopleSettledForCurrentKey ? userDirectorySearchResults : []),
        [isPeopleSettledForCurrentKey, userDirectorySearchResults],
    );
    const currentPeopleError = isPeopleSettledForCurrentKey ? peopleError : undefined;
    const currentProfile = isProfileSettledForCurrentKey ? profile : null;
    const currentProfileError = isProfileSettledForCurrentKey ? profileError : undefined;
    const peopleSearchError = currentPeopleError || currentProfileError;

    const publicDirectoryPending = publicDirectoryEnabled && (publicRoomsLoading || !isDirectorySettledForCurrentKey);
    const peoplePending = peopleSearchEnabled && (peopleLoading || !isPeopleSettledForCurrentKey);
    const profilePending = peopleSearchEnabled && (profileLoading || !isProfileSettledForCurrentKey);
    const anyRemotePending = publicDirectoryPending || peoplePending || profilePending || messagePending;

    const visibleRooms = useMemo(
        () => findVisibleRooms(cli, msc3946ProcessDynamicPredecessor),
        [cli, msc3946ProcessDynamicPredecessor],
    );
    const joinedRoomIds = useMemo(() => new Set(visibleRooms.map((room) => room.roomId)), [visibleRooms]);

    const possibleResults = useMemo<Result[]>(() => {
        const roomResults = visibleRooms.map(toRoomResult);
        const userResults: IMemberResult[] = [];

        // If we already have a DM with the user we're looking for, we will show that DM instead of the user themselves
        const alreadyAddedUserIds = roomResults.reduce((userIds, result) => {
            const userId = DMRoomMap.shared().getUserIdForRoomId(result.room.roomId);
            if (!userId) return userIds;
            if (result.room.getJoinedMemberCount() > 2) return userIds;
            userIds.set(userId, result);
            return userIds;
        }, new Map<string, IMemberResult | IRoomResult>());

        function addUserResults(users: Array<Member | RoomMember>, alreadyFiltered: boolean): void {
            for (const user of users) {
                // Make sure we don't have any user more than once
                if (alreadyAddedUserIds.has(user.userId)) {
                    const result = alreadyAddedUserIds.get(user.userId)!;
                    if (alreadyFiltered && isMemberResult(result) && !result.alreadyFiltered) {
                        // But if they were added as not yet filtered then mark them as already filtered to avoid
                        // culling this result based on local filtering.
                        result.alreadyFiltered = true;
                    }
                    continue;
                }
                const result = toMemberResult(user, alreadyFiltered);
                alreadyAddedUserIds.set(user.userId, result);
                userResults.push(result);
            }
        }
        addUserResults(findVisibleRoomMembers(visibleRooms, cli), false);
        addUserResults(currentUserDirectoryResults, true);
        if (currentProfile) {
            addUserResults([new DirectoryMember(currentProfile)], true);
        }

        return [
            ...SDKContextClass.instance.spaceStore.enabledMetaSpaces.map((spaceKey) => ({
                section: Section.Spaces,
                filter: [] as Filter[],
                avatar: <div className="mx_SpotlightDialog_metaspaceResult">{metaspaceToIcon(spaceKey)}</div>,
                name: getMetaSpaceName(spaceKey, SDKContextClass.instance.spaceStore.allRoomsInHome),
                onClick() {
                    SDKContextClass.instance.spaceStore.setActiveSpace(spaceKey);
                },
            })),
            ...roomResults,
            ...userResults,
            ...currentPublicRooms.map(toPublicRoomResult),
        ].filter((result) => filter === null || result.filter.includes(filter));
    }, [cli, visibleRooms, currentUserDirectoryResults, currentProfile, currentPublicRooms, filter]);

    const results = useMemo<Record<Section, Result[]>>(() => {
        const results: Record<Section, Result[]> = {
            [Section.People]: [],
            [Section.Rooms]: [],
            [Section.Spaces]: [],
            [Section.Suggestions]: [],
            [Section.PublicRoomsAndSpaces]: [],
        };

        // Group results in their respective sections
        if (trimmedQuery) {
            const lcQuery = trimmedQuery.toLowerCase();
            const normalizedQuery = normalize(trimmedQuery);

            possibleResults.forEach((entry) => {
                if (isRoomResult(entry)) {
                    // If the room is a DM with a user that is part of the user directory search results,
                    // we can assume the user is a relevant result, so include the DM with them too.
                    const userId = DMRoomMap.shared().getUserIdForRoomId(entry.room.roomId);
                    if (!currentUserDirectoryResults.some((user) => user.userId === userId)) {
                        if (
                            !entry.room.normalizedName?.includes(normalizedQuery) &&
                            !entry.room.getCanonicalAlias()?.toLowerCase().includes(lcQuery) &&
                            !entry.query?.some((q) => q.includes(lcQuery))
                        ) {
                            return; // bail, does not match query
                        }
                    }
                } else if (isMemberResult(entry)) {
                    if (!entry.alreadyFiltered && !entry.query?.some((q) => q.includes(lcQuery))) return; // bail, does not match query
                } else if (isPublicRoomResult(entry)) {
                    if (!entry.query?.some((q) => q.includes(lcQuery))) return; // bail, does not match query
                } else {
                    if (!entry.name.toLowerCase().includes(lcQuery) && !entry.query?.some((q) => q.includes(lcQuery)))
                        return; // bail, does not match query
                }

                results[entry.section].push(entry);
            });
        } else if (filter === Filter.PublicRooms || filter === Filter.PublicSpaces) {
            // return all results for public rooms if no query is given
            possibleResults.forEach((entry) => {
                if (isPublicRoomResult(entry)) {
                    results[entry.section].push(entry);
                }
            });
        } else if (filter === Filter.People) {
            // return all results for people if no query is given
            possibleResults.forEach((entry) => {
                if (isMemberResult(entry)) {
                    results[entry.section].push(entry);
                }
            });
        }

        // Sort results by most recent activity
        const myUserId = cli.getSafeUserId();
        for (const resultArray of Object.values(results)) {
            resultArray.sort((a: Result, b: Result) => {
                if (isRoomResult(a) || isRoomResult(b)) {
                    // Room results should appear at the top of the list
                    if (!isRoomResult(b)) return -1;
                    if (!isRoomResult(a)) return -1;

                    return compareRoomsByRecency(a.room, b.room, myUserId);
                } else if (isMemberResult(a) || isMemberResult(b)) {
                    // Member results should appear just after room results
                    if (!isMemberResult(b)) return -1;
                    if (!isMemberResult(a)) return -1;

                    return memberComparator(a.member, b.member);
                }
                return 0;
            });
        }

        return results;
    }, [cli, trimmedQuery, filter, possibleResults, currentUserDirectoryResults, memberComparator]);

    const { publicRooms: unfilteredPublicRooms, publicSpaces: unfilteredPublicSpaces } = useMemo(() => {
        if (filter !== null || !trimmedQuery) {
            return { publicRooms: [] as IPublicRoomsChunkRoom[], publicSpaces: [] as IPublicRoomsChunkRoom[] };
        }
        return splitPublicDirectoryResults(currentPublicRooms, joinedRoomIds, true);
    }, [filter, trimmedQuery, currentPublicRooms, joinedRoomIds]);

    const numResults =
        sum(Object.values(results).map((it) => it.length)) +
        (filter === null ? unfilteredPublicRooms.length + unfilteredPublicSpaces.length : 0) +
        messageResults.length;
    useWebSearchMetrics(numResults, query.length, true);

    const activeSpace = SDKContextClass.instance.spaceStore.activeSpaceRoom;
    const [spaceResults, spaceResultsLoading] = useSpaceResults(activeSpace ?? undefined, query);

    const userMovedFocusRef = useRef(false);
    const prevQueryFilterRef = useRef({ trimmedQuery, filter });
    const rovingContextRef = useRef(rovingContext);
    rovingContextRef.current = rovingContext;

    const renderedResultKey = useMemo(() => {
        const sectionKeys = Object.entries(results)
            .map(
                ([section, entries]) =>
                    `${section}:${entries
                        .map((entry) =>
                            isRoomResult(entry)
                                ? entry.room.roomId
                                : isMemberResult(entry)
                                  ? entry.member.userId
                                  : isPublicRoomResult(entry)
                                    ? entry.publicRoom.room_id
                                    : entry.name,
                        )
                        .join(",")}`,
            )
            .join("|");
        const pubRoomsKey = unfilteredPublicRooms.map((r) => r.room_id).join(",");
        const pubSpacesKey = unfilteredPublicSpaces.map((r) => r.room_id).join(",");
        const msgKey = messageResults.map((r) => r.context.getEvent().getId() ?? "").join(",");
        const spaceKey = spaceResults.map((r) => r.room_id).join(",");
        const threadKey = spotlightThreads.map((t) => t.thread.id).join(",");
        const recentKey = recentSearches.map((r) => r.roomId).join(",");
        return `${filter ?? "all"}::${trimmedQuery}::${anyRemotePending ? "1" : "0"}::${sectionKeys}::${pubRoomsKey}::${pubSpacesKey}::${msgKey}::${spaceKey}::${threadKey}::${recentKey}`;
    }, [
        filter,
        trimmedQuery,
        anyRemotePending,
        results,
        unfilteredPublicRooms,
        unfilteredPublicSpaces,
        messageResults,
        spaceResults,
        spotlightThreads,
        recentSearches,
    ]);

    const setQuery = (e: ChangeEvent<HTMLInputElement>): void => {
        const newQuery = transformSearchTerm(e.currentTarget.value);
        if (newQuery.trim() !== trimmedQuery) {
            directoryReqIdRef.current += 1;
            peopleReqIdRef.current += 1;
            profileReqIdRef.current += 1;
            setCompletedDirectory(null);
            setCompletedPeople(null);
            setCompletedProfile(null);
        }
        _setQuery(newQuery);
    };

    useEffect(() => {
        const queryOrFilterChanged =
            prevQueryFilterRef.current.trimmedQuery !== trimmedQuery || prevQueryFilterRef.current.filter !== filter;
        prevQueryFilterRef.current = { trimmedQuery, filter };

        if (queryOrFilterChanged) {
            userMovedFocusRef.current = false;
        }

        // Preserve an explicitly arrow-selected row across async arrivals; otherwise reconcile
        // default selection to the first DOM-ordered roving node after rendered results change.
        if (userMovedFocusRef.current) {
            return;
        }

        const timeout = setTimeout(() => {
            if (userMovedFocusRef.current) {
                return;
            }
            const ctx = rovingContextRef.current;
            const firstNode = ctx.state.nodes[0];
            if (firstNode && ctx.state.activeNode !== firstNode) {
                ctx.dispatch({
                    type: RovingStateActionType.SetFocus,
                    payload: { node: firstNode },
                });
                firstNode.scrollIntoView?.({
                    block: "nearest",
                });
            }
        });
        return () => clearTimeout(timeout);
    }, [trimmedQuery, filter, renderedResultKey]);

    const viewRoom = (
        room: {
            roomId: string;
            roomAlias?: string;
            autoJoin?: boolean;
            shouldPeek?: boolean;
            viaServers?: string[];
            joinRule?: IPublicRoomsChunkRoom["join_rule"];
        },
        persist = false,
        viaKeyboard = false,
    ): void => {
        if (persist) {
            const recents = new Set(SettingsStore.getValue("SpotlightSearch.recentSearches", null).reverse());
            // remove & add the room to put it at the end
            recents.delete(room.roomId);
            recents.add(room.roomId);

            void SettingsStore.setValue(
                "SpotlightSearch.recentSearches",
                null,
                SettingLevel.ACCOUNT,
                Array.from(recents).reverse().slice(0, MAX_RECENT_SEARCHES),
            );
        }

        defaultDispatcher.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            metricsTrigger: "WebUnifiedSearch",
            metricsViaKeyboard: viaKeyboard,
            room_id: room.roomId,
            room_alias: room.roomAlias,
            auto_join: room.autoJoin && !canAskToJoin(room.joinRule),
            should_peek: room.shouldPeek,
            via_servers: room.viaServers,
        });

        if (canAskToJoin(room.joinRule)) {
            defaultDispatcher.dispatch({ action: Action.PromptAskToJoin });
        }

        onFinished();
    };

    let otherSearchesSection: JSX.Element | undefined;
    if (trimmedQuery || (filter !== Filter.PublicRooms && filter !== Filter.PublicSpaces)) {
        otherSearchesSection = (
            <div
                className="mx_SpotlightDialog_section mx_SpotlightDialog_otherSearches"
                role="group"
                aria-labelledby="mx_SpotlightDialog_section_otherSearches"
            >
                <h4 id="mx_SpotlightDialog_section_otherSearches" role="presentation">
                    {trimmedQuery
                        ? _t("spotlight_dialog|heading_with_query", { query })
                        : _t("spotlight_dialog|heading_without_query")}
                </h4>
                <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_otherSearches">
                    {filter !== Filter.PublicSpaces && supportsSpaceFiltering && (
                        <Option
                            id="mx_SpotlightDialog_button_explorePublicSpaces"
                            onClick={() => setFilter(Filter.PublicSpaces)}
                        >
                            {filterToIcon(Filter.PublicSpaces)}
                            {filterToLabel(Filter.PublicSpaces)}
                        </Option>
                    )}
                    {filter !== Filter.PublicRooms && (
                        <Option
                            id="mx_SpotlightDialog_button_explorePublicRooms"
                            onClick={() => setFilter(Filter.PublicRooms)}
                        >
                            {filterToIcon(Filter.PublicRooms)}
                            {filterToLabel(Filter.PublicRooms)}
                        </Option>
                    )}
                    {filter !== Filter.People && (
                        <Option id="mx_SpotlightDialog_button_startChat" onClick={() => setFilter(Filter.People)}>
                            {filterToIcon(Filter.People)}
                            {filterToLabel(Filter.People)}
                        </Option>
                    )}
                    {filter !== Filter.Messages && (
                        <Option
                            id="mx_SpotlightDialog_button_searchMessages"
                            onClick={() => setFilter(Filter.Messages)}
                        >
                            <ChatIcon />
                            {_t("spotlight_dialog|messages_label")}
                        </Option>
                    )}
                </div>
            </div>
        );
    }

    let content: JSX.Element;
    if (trimmedQuery || filter !== null) {
        const resultMapper = (result: Result): JSX.Element => {
            if (isRoomResult(result)) {
                const notification = RoomNotificationStateStore.instance.getRoomState(result.room);
                const unreadLabel = roomAriaUnreadLabel(result.room, notification);
                const ariaProperties = {
                    "aria-label": unreadLabel ? `${result.room.name} ${unreadLabel}` : result.room.name,
                    "aria-describedby": `mx_SpotlightDialog_button_result_${result.room.roomId}_details`,
                };
                return (
                    <Option
                        id={`mx_SpotlightDialog_button_result_${result.room.roomId}`}
                        key={`${Section[result.section]}-${result.room.roomId}`}
                        onClick={(ev) => {
                            viewRoom({ roomId: result.room.roomId }, true, ev?.type !== "click");
                        }}
                        endAdornment={<RoomResultContextMenus room={result.room} />}
                        {...ariaProperties}
                    >
                        <DecoratedRoomAvatar room={result.room} size={AVATAR_SIZE} tooltipProps={{ tabIndex: -1 }} />
                        <span className="mx_SpotlightDialog_result_name" title={result.room.name}>
                            {result.room.name}
                        </span>
                        <NotificationBadge
                            notification={notification}
                            className="mx_SpotlightDialog_notificationBadge"
                        />
                        <RoomContextDetails
                            id={`mx_SpotlightDialog_button_result_${result.room.roomId}_details`}
                            className="mx_SpotlightDialog_result_details"
                            room={result.room}
                        />
                    </Option>
                );
            }
            if (isMemberResult(result)) {
                return (
                    <Option
                        id={`mx_SpotlightDialog_button_result_${result.member.userId}`}
                        key={`${Section[result.section]}-${result.member.userId}`}
                        onClick={() => {
                            void startDmOnFirstMessage(cli, [result.member]);
                            onFinished();
                        }}
                        aria-label={
                            result.member instanceof RoomMember ? result.member.rawDisplayName : result.member.name
                        }
                        aria-describedby={`mx_SpotlightDialog_button_result_${result.member.userId}_details`}
                    >
                        <SearchResultAvatar user={result.member} size={AVATAR_SIZE} />
                        <span
                            className="mx_SpotlightDialog_result_name"
                            title={
                                result.member instanceof RoomMember ? result.member.rawDisplayName : result.member.name
                            }
                        >
                            {result.member instanceof RoomMember ? result.member.rawDisplayName : result.member.name}
                        </span>
                        <div
                            id={`mx_SpotlightDialog_button_result_${result.member.userId}_details`}
                            className="mx_SpotlightDialog_result_details"
                        >
                            {result.member.userId}
                        </div>
                    </Option>
                );
            }
            if (isPublicRoomResult(result)) {
                const clientRoom = cli.getRoom(result.publicRoom.room_id);
                const joinRule = result.publicRoom.join_rule;
                // Element Web currently does not allow guests to join rooms, so we
                // instead show them view buttons for all rooms. If the room is not
                // world readable, a modal will appear asking you to register first. If
                // it is readable, the preview appears as normal.
                const showViewButton =
                    clientRoom?.getMyMembership() === KnownMembership.Join ||
                    (result.publicRoom.world_readable && !canAskToJoin(joinRule)) ||
                    cli.isGuest();

                const listener = (ev: ButtonEvent): void => {
                    ev.stopPropagation();

                    const { publicRoom } = result;
                    viewRoom(
                        {
                            roomAlias: publicRoom.canonical_alias || publicRoom.aliases?.[0],
                            roomId: publicRoom.room_id,
                            autoJoin: !result.publicRoom.world_readable && !cli.isGuest(),
                            shouldPeek: result.publicRoom.world_readable || cli.isGuest(),
                            viaServers: config ? [config.roomServer] : undefined,
                            joinRule,
                        },
                        true,
                        ev.type !== "click",
                    );
                };

                let buttonLabel;
                if (showViewButton) {
                    buttonLabel = _t("action|view");
                } else {
                    buttonLabel = canAskToJoin(joinRule) ? _t("action|ask_to_join") : _t("action|join");
                }

                return (
                    <Option
                        id={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}`}
                        className="mx_SpotlightDialog_result_multiline"
                        key={`${Section[result.section]}-${result.publicRoom.room_id}`}
                        onClick={listener}
                        endAdornment={
                            <AccessibleButton
                                kind={showViewButton ? "primary_outline" : "primary"}
                                onClick={listener}
                                tabIndex={-1}
                            >
                                {buttonLabel}
                            </AccessibleButton>
                        }
                        aria-labelledby={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_name`}
                        aria-describedby={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_alias`}
                        aria-details={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_details`}
                    >
                        <RoomAvatar
                            className="mx_SearchResultAvatar"
                            oobData={{
                                roomId: result.publicRoom.room_id,
                                name: result.publicRoom.name,
                                avatarUrl: result.publicRoom.avatar_url,
                                roomType: result.publicRoom.room_type,
                            }}
                            size={AVATAR_SIZE}
                        />
                        <PublicRoomResultDetails
                            room={result.publicRoom}
                            labelId={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_name`}
                            descriptionId={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_alias`}
                            detailsId={`mx_SpotlightDialog_button_result_${result.publicRoom.room_id}_details`}
                        />
                    </Option>
                );
            }

            // IResult case
            return (
                <Option
                    id={`mx_SpotlightDialog_button_result_${result.name}`}
                    key={`${Section[result.section]}-${result.name}`}
                    onClick={result.onClick ?? null}
                >
                    {result.avatar}
                    {result.name}
                    {result.description}
                </Option>
            );
        };

        let peopleSection: JSX.Element | undefined;
        if (results[Section.People].length) {
            peopleSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_people"
                >
                    <h4 id="mx_SpotlightDialog_section_people" role="presentation">
                        {_t("invite|recents_section")}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_people">
                        {results[Section.People].slice(0, SECTION_LIMIT).map(resultMapper)}
                    </div>
                </div>
            );
        }

        let suggestionsSection: JSX.Element | undefined;
        if (
            (results[Section.Suggestions].length || Boolean(peopleSearchError)) &&
            (filter === Filter.People || (filter === null && trimmedQuery))
        ) {
            const limit = filter === null ? UNFILTERED_SECTION_LIMIT : SECTION_LIMIT;
            suggestionsSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_suggestions"
                >
                    <div className="mx_SpotlightDialog_sectionHeader">
                        <h4 id="mx_SpotlightDialog_section_suggestions" role="presentation">
                            {filter === null ? _t("common|people") : _t("common|suggestions")}
                        </h4>
                        {filter === null && results[Section.Suggestions].length > 0 && (
                            <AccessibleButton
                                kind="link"
                                className="mx_SpotlightDialog_seeAll"
                                onClick={() => setFilter(Filter.People)}
                            >
                                {_t("spotlight_dialog|see_all")}
                            </AccessibleButton>
                        )}
                    </div>
                    {results[Section.Suggestions].length > 0 && (
                        <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_suggestions">
                            {results[Section.Suggestions].slice(0, limit).map(resultMapper)}
                        </div>
                    )}
                    {peopleSearchError && (
                        <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                            {_t("spotlight_dialog|failed_querying_people")}
                        </div>
                    )}
                </div>
            );
        }

        let messagesSection: JSX.Element | undefined;
        const showMessagesSection =
            filter === Filter.Messages ||
            (filter === null && trimmedQuery.length > 0 && (messageResults.length > 0 || Boolean(messageError)));
        if (showMessagesSection) {
            const limit = filter === null ? UNFILTERED_SECTION_LIMIT : SECTION_LIMIT;
            const visibleMessages = messageResults.slice(0, limit);
            messagesSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results mx_SpotlightDialog_messages"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_messages"
                >
                    <div className="mx_SpotlightDialog_sectionHeader">
                        <h4 id="mx_SpotlightDialog_section_messages" role="presentation">
                            {_t("spotlight_dialog|messages_label")}
                        </h4>
                        {filter === null && (
                            <AccessibleButton
                                kind="link"
                                className="mx_SpotlightDialog_seeAll"
                                onClick={() => setFilter(Filter.Messages)}
                            >
                                {_t("spotlight_dialog|see_all")}
                            </AccessibleButton>
                        )}
                    </div>
                    <div>
                        {(visibleMessages.length > 0 || (filter === Filter.Messages && messagesHasMore)) && (
                            <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_messages">
                                {visibleMessages.map((res) => {
                                    const event = res.context.getEvent();
                                    const eventId = event.getId();
                                    const roomId = event.getRoomId();
                                    if (!eventId || !roomId) return null;
                                    const room = cli.getRoom(roomId);
                                    const roomName = room?.name ?? roomId;
                                    const senderName = event.sender?.rawDisplayName ?? event.getSender() ?? "";
                                    const timeLabel = humanizeTime(event.getTs());
                                    const snippet = extractMessageSnippet(event);
                                    return (
                                        <Option
                                            id={`mx_SpotlightDialog_button_message_${eventId}`}
                                            className="mx_SpotlightDialog_result_multiline"
                                            key={`${roomId}-${eventId}`}
                                            onClick={(ev) => {
                                                defaultDispatcher.dispatch<ViewRoomPayload>({
                                                    action: Action.ViewRoom,
                                                    metricsTrigger: "WebUnifiedSearch",
                                                    metricsViaKeyboard: ev?.type !== "click",
                                                    room_id: roomId,
                                                    event_id: eventId,
                                                    highlighted: true,
                                                    scroll_into_view: true,
                                                });
                                                onFinished();
                                            }}
                                            aria-labelledby={`mx_SpotlightDialog_button_message_${eventId}_label`}
                                            aria-describedby={`mx_SpotlightDialog_button_message_${eventId}_details`}
                                        >
                                            {room ? (
                                                <DecoratedRoomAvatar
                                                    room={room}
                                                    size={AVATAR_SIZE}
                                                    tooltipProps={{ tabIndex: -1 }}
                                                />
                                            ) : (
                                                <RoomAvatar
                                                    className="mx_SearchResultAvatar"
                                                    oobData={{ roomId, name: roomName }}
                                                    size={AVATAR_SIZE}
                                                />
                                            )}
                                            <MessageResultDetails
                                                roomName={roomName}
                                                senderName={senderName}
                                                timeLabel={timeLabel}
                                                snippet={snippet}
                                                highlights={messageHighlights}
                                                labelId={`mx_SpotlightDialog_button_message_${eventId}_label`}
                                                detailsId={`mx_SpotlightDialog_button_message_${eventId}_details`}
                                            />
                                        </Option>
                                    );
                                })}
                                {filter === Filter.Messages && messagesHasMore && !messagePending && (
                                    <Option
                                        id="mx_SpotlightDialog_button_loadMoreMessages"
                                        onClick={() => {
                                            if (!messagePending && !messagesLoadingMore) {
                                                void loadMoreMessages();
                                            }
                                        }}
                                    >
                                        {messagesLoadingMore ? <Spinner size={16} /> : _t("spotlight_dialog|load_more")}
                                    </Option>
                                )}
                            </div>
                        )}
                        {messageError ? (
                            <div className="mx_SpotlightDialog_otherSearches_messageSearchText" role="alert">
                                {_t("spotlight_dialog|failed_querying_messages")}
                            </div>
                        ) : (
                            visibleMessages.length === 0 &&
                            !messagesHasMore &&
                            filter === Filter.Messages &&
                            !messagePending &&
                            trimmedQuery.length > 0 && (
                                <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                                    {_t("spotlight_dialog|no_messages_found")}
                                </div>
                            )
                        )}
                        {isEncryptedRoomsOmitted && (
                            <div className="mx_SpotlightDialog_notice">
                                {_t("spotlight_dialog|encrypted_rooms_not_searched_web")}
                            </div>
                        )}
                        {(isSeshatIncomplete || hasSeshatError) && (
                            <div className="mx_SpotlightDialog_notice">
                                {hasSeshatError
                                    ? _t("spotlight_dialog|failed_querying_messages")
                                    : _t("spotlight_dialog|searching")}
                            </div>
                        )}
                    </div>
                </div>
            );
        }

        let roomsSection: JSX.Element | undefined;
        if (results[Section.Rooms].length) {
            roomsSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_rooms"
                >
                    <h4 id="mx_SpotlightDialog_section_rooms" role="presentation">
                        {_t("common|rooms")}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_rooms">
                        {results[Section.Rooms].slice(0, SECTION_LIMIT).map(resultMapper)}
                    </div>
                </div>
            );
        }

        let spacesSection: JSX.Element | undefined;
        if (results[Section.Spaces].length) {
            spacesSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_spaces"
                >
                    <h4 id="mx_SpotlightDialog_section_spaces" role="presentation">
                        {_t("spotlight_dialog|spaces_title")}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_spaces">
                        {results[Section.Spaces].slice(0, SECTION_LIMIT).map(resultMapper)}
                    </div>
                </div>
            );
        }

        let publicRoomsSection: JSX.Element | undefined;
        let publicSpacesSection: JSX.Element | undefined;
        if (filter === Filter.PublicRooms || filter === Filter.PublicSpaces) {
            let sectionContent: JSX.Element | JSX.Element[];
            if (currentPublicRoomsError) {
                sectionContent = (
                    <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                        {filter === Filter.PublicRooms
                            ? _t("spotlight_dialog|failed_querying_public_rooms")
                            : _t("spotlight_dialog|failed_querying_public_spaces")}
                    </div>
                );
            } else {
                sectionContent = results[Section.PublicRoomsAndSpaces].slice(0, SECTION_LIMIT).map(resultMapper);
            }

            publicRoomsSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_publicRooms"
                >
                    <div className="mx_SpotlightDialog_sectionHeader">
                        <h4 id="mx_SpotlightDialog_section_publicRooms" role="presentation">
                            {_t("common|suggestions")}
                        </h4>
                        <div className="mx_SpotlightDialog_options">
                            <NetworkDropdown protocols={protocols} config={config ?? null} setConfig={setConfig} />
                        </div>
                    </div>
                    {currentPublicRoomsError ? (
                        <div>{sectionContent}</div>
                    ) : (
                        <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_publicRooms">
                            {sectionContent}
                        </div>
                    )}
                </div>
            );
        } else if (filter === null && trimmedQuery) {
            if (currentPublicRoomsError) {
                publicRoomsSection = (
                    <div
                        className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                        role="group"
                        aria-labelledby="mx_SpotlightDialog_section_publicRooms"
                    >
                        <div className="mx_SpotlightDialog_sectionHeader">
                            <h4 id="mx_SpotlightDialog_section_publicRooms" role="presentation">
                                {_t("spotlight_dialog|public_rooms_label")}
                            </h4>
                        </div>
                        <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                            {_t("spotlight_dialog|failed_querying_public_rooms")}
                        </div>
                    </div>
                );
            } else {
                if (unfilteredPublicRooms.length > 0) {
                    publicRoomsSection = (
                        <div
                            className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                            role="group"
                            aria-labelledby="mx_SpotlightDialog_section_publicRooms"
                        >
                            <div className="mx_SpotlightDialog_sectionHeader">
                                <h4 id="mx_SpotlightDialog_section_publicRooms" role="presentation">
                                    {_t("spotlight_dialog|public_rooms_label")}
                                </h4>
                                <AccessibleButton
                                    kind="link"
                                    className="mx_SpotlightDialog_seeAll"
                                    onClick={() => setFilter(Filter.PublicRooms)}
                                >
                                    {_t("spotlight_dialog|see_all")}
                                </AccessibleButton>
                            </div>
                            <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_publicRooms">
                                {unfilteredPublicRooms
                                    .slice(0, UNFILTERED_SECTION_LIMIT)
                                    .map((room) => resultMapper(toPublicRoomResult(room)))}
                            </div>
                        </div>
                    );
                }

                if (unfilteredPublicSpaces.length > 0 && supportsSpaceFiltering) {
                    publicSpacesSection = (
                        <div
                            className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                            role="group"
                            aria-labelledby="mx_SpotlightDialog_section_publicSpaces"
                        >
                            <div className="mx_SpotlightDialog_sectionHeader">
                                <h4 id="mx_SpotlightDialog_section_publicSpaces" role="presentation">
                                    {_t("spotlight_dialog|public_spaces_label")}
                                </h4>
                                <AccessibleButton
                                    kind="link"
                                    className="mx_SpotlightDialog_seeAll"
                                    onClick={() => setFilter(Filter.PublicSpaces)}
                                >
                                    {_t("spotlight_dialog|see_all")}
                                </AccessibleButton>
                            </div>
                            <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_publicSpaces">
                                {unfilteredPublicSpaces
                                    .slice(0, UNFILTERED_SECTION_LIMIT)
                                    .map((space) => resultMapper(toPublicRoomResult(space)))}
                            </div>
                        </div>
                    );
                }
            }
        }

        let spaceRoomsSection: JSX.Element | undefined;
        if (spaceResults.length && activeSpace && filter === null) {
            spaceRoomsSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_spaceRooms"
                >
                    <h4 id="mx_SpotlightDialog_section_spaceRooms" role="presentation">
                        {_t("spotlight_dialog|other_rooms_in_space", { spaceName: activeSpace.name })}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_spaceRooms">
                        {spaceResults.slice(0, SECTION_LIMIT).map((room: HierarchyRoom): JSX.Element => (
                            <Option
                                id={`mx_SpotlightDialog_button_result_${room.room_id}`}
                                key={room.room_id}
                                onClick={(ev) => {
                                    viewRoom({ roomId: room.room_id }, true, ev?.type !== "click");
                                }}
                            >
                                <BaseAvatar
                                    name={room.name}
                                    idName={room.room_id}
                                    url={
                                        room.avatar_url
                                            ? mediaFromMxc(room.avatar_url).getSquareThumbnailHttp(
                                                  parseInt(AVATAR_SIZE, 10),
                                              )
                                            : null
                                    }
                                    size={AVATAR_SIZE}
                                />
                                {room.name || room.canonical_alias}
                                {room.name && room.canonical_alias && (
                                    <div className="mx_SpotlightDialog_result_details">{room.canonical_alias}</div>
                                )}
                            </Option>
                        ))}
                        {spaceResultsLoading && <Spinner />}
                    </div>
                </div>
            );
        }

        let joinRoomSection: JSX.Element | undefined;
        if (
            trimmedQuery.startsWith("#") &&
            trimmedQuery.includes(":") &&
            (!getCachedRoomIdForAlias(trimmedQuery) || !cli.getRoom(getCachedRoomIdForAlias(trimmedQuery)!.roomId))
        ) {
            joinRoomSection = (
                <div className="mx_SpotlightDialog_section mx_SpotlightDialog_otherSearches" role="group">
                    <div
                        role="listbox"
                        aria-label={_t("spotlight_dialog|join_button_text", { roomAddress: trimmedQuery })}
                    >
                        <Option
                            id="mx_SpotlightDialog_button_joinRoomAlias"
                            onClick={(ev) => {
                                defaultDispatcher.dispatch<ViewRoomPayload>({
                                    action: Action.ViewRoom,
                                    room_alias: trimmedQuery,
                                    auto_join: true,
                                    metricsTrigger: "WebUnifiedSearch",
                                    metricsViaKeyboard: ev?.type !== "click",
                                });
                                onFinished();
                            }}
                        >
                            <RoomIcon />
                            {_t("spotlight_dialog|join_button_text", {
                                roomAddress: trimmedQuery,
                            })}
                        </Option>
                    </div>
                </div>
            );
        }

        let hiddenResultsSection: JSX.Element | undefined;
        if (filter === Filter.People) {
            hiddenResultsSection = (
                <div className="mx_SpotlightDialog_section mx_SpotlightDialog_hiddenResults" role="group">
                    <h4 role="presentation">{_t("spotlight_dialog|result_may_be_hidden_privacy_warning")}</h4>
                    <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                        {_t("spotlight_dialog|cant_find_person_helpful_hint")}
                    </div>
                    <div role="listbox" aria-label={_t("spotlight_dialog|copy_link_text")}>
                        <TooltipOption
                            id="mx_SpotlightDialog_button_inviteLink"
                            className="mx_SpotlightDialog_inviteLink"
                            onClick={() => {
                                setInviteLinkCopied(true);
                                void copyPlainTextToClipboard(ownInviteLink);
                            }}
                            onTooltipOpenChange={(open) => {
                                if (!open) setInviteLinkCopied(false);
                            }}
                            title={inviteLinkCopied ? _t("common|copied") : _t("action|copy")}
                        >
                            <span className="mx_AccessibleButton mx_AccessibleButton_hasKind mx_AccessibleButton_kind_primary_outline">
                                <LinkIcon />
                                {_t("spotlight_dialog|copy_link_text")}
                            </span>
                        </TooltipOption>
                    </div>
                </div>
            );
        } else if (trimmedQuery && (filter === Filter.PublicRooms || filter === Filter.PublicSpaces)) {
            hiddenResultsSection = (
                <div className="mx_SpotlightDialog_section mx_SpotlightDialog_hiddenResults" role="group">
                    <h4 role="presentation">{_t("spotlight_dialog|result_may_be_hidden_warning")}</h4>
                    <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                        {_t("spotlight_dialog|cant_find_room_helpful_hint")}
                    </div>
                    <div role="listbox" aria-label={_t("spotlight_dialog|create_new_room_button")}>
                        <Option
                            id="mx_SpotlightDialog_button_createNewRoom"
                            className="mx_SpotlightDialog_createRoom"
                            onClick={() =>
                                defaultDispatcher.dispatch({
                                    action: Action.CreateRoom,
                                    public: true,
                                    defaultName: capitalize(trimmedQuery),
                                })
                            }
                        >
                            <span className="mx_AccessibleButton mx_AccessibleButton_hasKind mx_AccessibleButton_kind_primary_outline">
                                <RoomIcon />
                                {_t("spotlight_dialog|create_new_room_button")}
                            </span>
                        </Option>
                    </div>
                </div>
            );
        }

        let groupChatSection: JSX.Element | undefined;
        if (filter === Filter.People) {
            groupChatSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_otherSearches"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_groupChat"
                >
                    <h4 id="mx_SpotlightDialog_section_groupChat" role="presentation">
                        {_t("spotlight_dialog|group_chat_section_title")}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_groupChat">
                        <Option
                            id="mx_SpotlightDialog_button_startGroupChat"
                            onClick={() => showStartChatInviteDialog(trimmedQuery)}
                        >
                            <GroupIcon />
                            {_t("spotlight_dialog|start_group_chat_button")}
                        </Option>
                    </div>
                </div>
            );
        }

        // The shortcuts below the results are options in their own right, so with nothing above them
        // the first one is selected by default and enter drops the user into a filter they never
        // asked for. Saying there are no results gives that default selection somewhere harmless to
        // land, and the shortcuts are still an arrow key away.
        let noResultsSection: JSX.Element | undefined;
        const hasResults =
            !!results[Section.People].length ||
            ((filter === Filter.People || (filter === null && !!trimmedQuery)) &&
                !!results[Section.Suggestions].length) ||
            !!results[Section.Rooms].length ||
            !!results[Section.Spaces].length ||
            (filter !== null && !!results[Section.PublicRoomsAndSpaces].length) ||
            (filter === null && (!!unfilteredPublicRooms.length || !!unfilteredPublicSpaces.length)) ||
            ((filter === Filter.Messages || (filter === null && !!trimmedQuery)) && !!messageResults.length) ||
            (filter === null && !!spaceResults.length) ||
            !!joinRoomSection;
        if (trimmedQuery && !hasResults) {
            if (anyRemotePending) {
                noResultsSection = (
                    <div className="mx_SpotlightDialog_section mx_SpotlightDialog_results" role="status">
                        <div className="mx_SpotlightDialog_otherSearches_messageSearchText">
                            {_t("spotlight_dialog|searching")}
                        </div>
                    </div>
                );
            } else if (filter !== Filter.Messages && !currentPublicRoomsError && !messageError && !peopleSearchError) {
                noResultsSection = (
                    <div className="mx_SpotlightDialog_section mx_SpotlightDialog_results" role="group">
                        <div role="listbox" aria-label={_t("spotlight_dialog|no_results")}>
                            <Option id="mx_SpotlightDialog_button_noResults" onClick={null}>
                                {_t("spotlight_dialog|no_results")}
                            </Option>
                        </div>
                        {filter === null && isEncryptedRoomsOmitted && (
                            <div className="mx_SpotlightDialog_notice">
                                {_t("spotlight_dialog|encrypted_rooms_not_searched_web")}
                            </div>
                        )}
                    </div>
                );
            }
        }

        content =
            filter === null ? (
                <>
                    {noResultsSection}
                    {peopleSection}
                    {roomsSection}
                    {spacesSection}
                    {spaceRoomsSection}
                    {messagesSection}
                    {suggestionsSection}
                    {publicRoomsSection}
                    {publicSpacesSection}
                    {joinRoomSection}
                    {otherSearchesSection}
                </>
            ) : (
                <>
                    {noResultsSection}
                    {peopleSection}
                    {suggestionsSection}
                    {roomsSection}
                    {spacesSection}
                    {messagesSection}
                    {publicRoomsSection}
                    {joinRoomSection}
                    {hiddenResultsSection}
                    {otherSearchesSection}
                    {groupChatSection}
                </>
            );
    } else {
        const openThread = (item: SpotlightThreadItem, viaKeyboard: boolean): void => {
            if (item.rootEvent) {
                defaultDispatcher.dispatch<ViewRoomPayload>({
                    action: Action.ViewRoom,
                    metricsTrigger: "WebUnifiedSearch",
                    metricsViaKeyboard: viaKeyboard,
                    room_id: item.room.roomId,
                    deferred_action: {
                        action: Action.ShowThread,
                        rootEvent: item.rootEvent,
                        initialEvent: item.latestEvent,
                        highlighted: true,
                        scrollIntoView: true,
                    },
                });
            } else if (item.latestEvent) {
                defaultDispatcher.dispatch<ViewRoomPayload>({
                    action: Action.ViewRoom,
                    metricsTrigger: "WebUnifiedSearch",
                    metricsViaKeyboard: viaKeyboard,
                    room_id: item.room.roomId,
                    event_id: item.latestEvent.getId(),
                    highlighted: true,
                    scroll_into_view: true,
                });
            } else {
                defaultDispatcher.dispatch<ViewRoomPayload>({
                    action: Action.ViewRoom,
                    metricsTrigger: "WebUnifiedSearch",
                    metricsViaKeyboard: viaKeyboard,
                    room_id: item.room.roomId,
                });
            }
            onFinished();
        };

        let threadsSection: JSX.Element | undefined;
        if (spotlightThreads.length > 0) {
            const visibleThreads = threadsExpanded
                ? spotlightThreads
                : spotlightThreads.slice(0, EMPTY_THREADS_INITIAL_LIMIT);
            const unreadThreads = visibleThreads.filter((t) => t.unread);
            const readThreads = visibleThreads.filter((t) => !t.unread);

            const renderThreadOption = (item: SpotlightThreadItem): JSX.Element => (
                <Option
                    id={`mx_SpotlightDialog_button_thread_${item.thread.id}`}
                    className="mx_SpotlightDialog_result_multiline"
                    key={item.thread.id}
                    onClick={(ev) => openThread(item, ev?.type !== "click")}
                    aria-labelledby={`mx_SpotlightDialog_button_thread_${item.thread.id}_label`}
                    aria-describedby={`mx_SpotlightDialog_button_thread_${item.thread.id}_details`}
                >
                    <DecoratedRoomAvatar room={item.room} size={AVATAR_SIZE} tooltipProps={{ tabIndex: -1 }} />
                    <ThreadResultDetails
                        roomName={item.room.name}
                        timeLabel={item.timeLabel}
                        unread={item.unread}
                        rootPreview={item.rootPreview}
                        latestPreview={item.latestPreview}
                        decoration={item.decoration}
                        labelId={`mx_SpotlightDialog_button_thread_${item.thread.id}_label`}
                        detailsId={`mx_SpotlightDialog_button_thread_${item.thread.id}_details`}
                    />
                </Option>
            );

            threadsSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_results mx_SpotlightDialog_threads"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_threads"
                >
                    <div className="mx_SpotlightDialog_sectionHeader">
                        <h4 id="mx_SpotlightDialog_section_threads" role="presentation">
                            {_t("spotlight_dialog|threads_section_title")}
                        </h4>
                        {spotlightThreads.length > EMPTY_THREADS_INITIAL_LIMIT && (
                            <AccessibleButton
                                kind="link"
                                className="mx_SpotlightDialog_seeAll"
                                onClick={() => setThreadsExpanded((prev) => !prev)}
                            >
                                {threadsExpanded
                                    ? _t("spotlight_dialog|show_less")
                                    : _t("spotlight_dialog|show_all_count", { count: spotlightThreads.length })}
                            </AccessibleButton>
                        )}
                    </div>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_threads">
                        {unreadThreads.length > 0 && (
                            <>
                                <div className="mx_SpotlightDialog_threadsSubheader" role="presentation">
                                    {_t("spotlight_dialog|threads_unread_heading", { count: unreadThreads.length })}
                                </div>
                                {unreadThreads.map(renderThreadOption)}
                            </>
                        )}
                        {readThreads.length > 0 && (
                            <>
                                <div className="mx_SpotlightDialog_threadsSubheader" role="presentation">
                                    {_t("spotlight_dialog|threads_read_heading")}
                                </div>
                                {readThreads.map(renderThreadOption)}
                            </>
                        )}
                    </div>
                </div>
            );
        }

        let recentSearchesSection: JSX.Element | undefined;
        if (recentSearches.length) {
            recentSearchesSection = (
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_recentSearches"
                    role="group"
                    // Firefox sometimes makes this element focusable due to overflow,
                    // so force it out of tab order by default.
                    tabIndex={-1}
                    aria-labelledby="mx_SpotlightDialog_section_recentSearches"
                >
                    <h4 role="presentation">
                        <span id="mx_SpotlightDialog_section_recentSearches">
                            {_t("spotlight_dialog|recent_searches_section_title")}
                        </span>
                        <AccessibleButton kind="link" onClick={clearRecentSearches}>
                            {_t("action|clear")}
                        </AccessibleButton>
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_recentSearches">
                        {recentSearches.map((room) => {
                            const notification = RoomNotificationStateStore.instance.getRoomState(room);
                            const unreadLabel = roomAriaUnreadLabel(room, notification);
                            const ariaProperties = {
                                "aria-label": unreadLabel ? `${room.name} ${unreadLabel}` : room.name,
                                "aria-describedby": `mx_SpotlightDialog_button_recentSearch_${room.roomId}_details`,
                            };
                            return (
                                <Option
                                    id={`mx_SpotlightDialog_button_recentSearch_${room.roomId}`}
                                    key={room.roomId}
                                    onClick={(ev) => {
                                        viewRoom({ roomId: room.roomId }, true, ev?.type !== "click");
                                    }}
                                    endAdornment={<RoomResultContextMenus room={room} />}
                                    {...ariaProperties}
                                >
                                    <DecoratedRoomAvatar
                                        room={room}
                                        size={AVATAR_SIZE}
                                        tooltipProps={{ tabIndex: -1 }}
                                    />
                                    {room.name}
                                    <NotificationBadge
                                        notification={notification}
                                        className="mx_SpotlightDialog_notificationBadge"
                                    />
                                    <RoomContextDetails
                                        id={`mx_SpotlightDialog_button_recentSearch_${room.roomId}_details`}
                                        className="mx_SpotlightDialog_result_details"
                                        room={room}
                                    />
                                </Option>
                            );
                        })}
                    </div>
                </div>
            );
        }

        content = (
            <>
                {threadsSection}
                <div
                    className="mx_SpotlightDialog_section mx_SpotlightDialog_recentlyViewed"
                    role="group"
                    aria-labelledby="mx_SpotlightDialog_section_recentlyViewed"
                >
                    <h4 id="mx_SpotlightDialog_section_recentlyViewed" role="presentation">
                        {_t("spotlight_dialog|recently_viewed_section_title")}
                    </h4>
                    <div role="listbox" aria-labelledby="mx_SpotlightDialog_section_recentlyViewed">
                        {BreadcrumbsStore.instance.rooms
                            .filter((r) => r.roomId !== SDKContextClass.instance.roomViewStore.getRoomId())
                            .map((room) => (
                                <TooltipOption
                                    id={`mx_SpotlightDialog_button_recentlyViewed_${room.roomId}`}
                                    title={room.name}
                                    key={room.roomId}
                                    onClick={(ev) => {
                                        viewRoom({ roomId: room.roomId }, false, ev.type !== "click");
                                    }}
                                >
                                    <DecoratedRoomAvatar room={room} size="32px" tooltipProps={{ tabIndex: -1 }} />
                                    {room.name}
                                </TooltipOption>
                            ))}
                    </div>
                </div>

                {recentSearchesSection}
                {otherSearchesSection}
            </>
        );
    }

    const onDialogKeyDown = (ev: KeyboardEvent | React.KeyboardEvent): void => {
        const navigationAction = getKeyBindingsManager().getNavigationAction(ev);
        switch (navigationAction) {
            case KeyBindingAction.FilterRooms:
                ev.stopPropagation();
                ev.preventDefault();
                onFinished();
                break;
        }

        let node: HTMLElement | undefined;
        const accessibilityAction = getKeyBindingsManager().getAccessibilityAction(ev);
        switch (accessibilityAction) {
            case KeyBindingAction.Escape:
                ev.stopPropagation();
                ev.preventDefault();
                onFinished();
                break;
            case KeyBindingAction.ArrowUp:
            case KeyBindingAction.ArrowDown:
                ev.stopPropagation();
                ev.preventDefault();

                if (rovingContext.state.activeNode && rovingContext.state.nodes.length > 0) {
                    let nodes = rovingContext.state.nodes;
                    if (!query && filter === null) {
                        // If the current selection is not in the recently viewed row then only include the
                        // first recently viewed so that is the target when the user is switching into recently viewed.
                        const keptRecentlyViewedRef = nodeIsForRecentlyViewed(rovingContext.state.activeNode)
                            ? rovingContext.state.activeNode
                            : nodes.find(nodeIsForRecentlyViewed);
                        // exclude all other recently viewed items from the list so up/down arrows skip them
                        nodes = nodes.filter((ref) => ref === keptRecentlyViewedRef || !nodeIsForRecentlyViewed(ref));
                    }

                    const idx = nodes.indexOf(rovingContext.state.activeNode);
                    node = findNextSiblingElement(
                        nodes,
                        idx + (accessibilityAction === KeyBindingAction.ArrowUp ? -1 : 1),
                    );
                }
                break;

            case KeyBindingAction.ArrowLeft:
            case KeyBindingAction.ArrowRight:
                // only handle these keys when we are in the recently viewed row of options
                if (
                    !query &&
                    filter === null &&
                    rovingContext.state.activeNode &&
                    rovingContext.state.nodes.length > 0 &&
                    nodeIsForRecentlyViewed(rovingContext.state.activeNode)
                ) {
                    // we only intercept left/right arrows when the field is empty, and they'd do nothing anyway
                    ev.stopPropagation();
                    ev.preventDefault();

                    const nodes = rovingContext.state.nodes.filter(nodeIsForRecentlyViewed);
                    const idx = nodes.indexOf(rovingContext.state.activeNode);
                    node = findNextSiblingElement(
                        nodes,
                        idx + (accessibilityAction === KeyBindingAction.ArrowLeft ? -1 : 1),
                    );
                }
                break;
        }

        if (node) {
            userMovedFocusRef.current = true;
            rovingContext.dispatch({
                type: RovingStateActionType.SetFocus,
                payload: { node },
            });
            node?.scrollIntoView({
                block: "nearest",
            });
        }
    };

    const onKeyDown = (ev: React.KeyboardEvent): void => {
        const action = getKeyBindingsManager().getAccessibilityAction(ev);

        switch (action) {
            case KeyBindingAction.Backspace:
                if (!query && filter !== null) {
                    ev.stopPropagation();
                    ev.preventDefault();
                    setFilter(null);
                }
                break;
            case KeyBindingAction.Enter:
                ev.stopPropagation();
                ev.preventDefault();
                rovingContext.state.activeNode?.click();
                break;
        }
    };

    const activeDescendant = rovingContext.state.activeNode?.id;

    return (
        <>
            <div id="mx_SpotlightDialog_keyboardPrompt">
                {_t(
                    "spotlight_dialog|keyboard_scroll_hint",
                    {},
                    {
                        arrows: () => (
                            <>
                                <kbd>↓</kbd>
                                <kbd>↑</kbd>
                                {filter === null && !query && <kbd>←</kbd>}
                                {filter === null && !query && <kbd>→</kbd>}
                            </>
                        ),
                    },
                )}
            </div>

            <BaseDialog
                className="mx_SpotlightDialog"
                onFinished={onFinished}
                hasCancel={false}
                onKeyDown={onDialogKeyDown}
                screenName="UnifiedSearch"
                aria-label={_t("spotlight_dialog|search_dialog")}
            >
                <div className="mx_SpotlightDialog_searchBox mx_textinput">
                    {filter !== null && (
                        <div className="mx_SpotlightDialog_filter">
                            {filterToIcon(filter)}
                            <span>{filterToLabel(filter)}</span>
                            <AccessibleButton
                                tabIndex={-1}
                                title={_t("spotlight_dialog|remove_filter", {
                                    filter: filterToLabel(filter),
                                })}
                                className="mx_SpotlightDialog_filter--close"
                                onClick={() => setFilter(null)}
                            >
                                <CloseIcon />
                            </AccessibleButton>
                        </div>
                    )}
                    <input
                        ref={inputRef}
                        autoFocus
                        type="text"
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck="false"
                        placeholder={_t("action|search")}
                        value={query}
                        onChange={setQuery}
                        onKeyDown={onKeyDown}
                        aria-owns="mx_SpotlightDialog_content"
                        aria-activedescendant={activeDescendant}
                        aria-label={_t("action|search")}
                        aria-describedby="mx_SpotlightDialog_keyboardPrompt"
                    />
                    {(publicRoomsLoading || peopleLoading || profileLoading || messagesLoading) && (
                        <Spinner size={24} />
                    )}
                </div>

                {/* Scrollable results container must be keyboard-focusable (axe scrollable-region-focusable) */}
                <div
                    ref={scrollContainerRef}
                    id="mx_SpotlightDialog_content"
                    role="region"
                    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                    tabIndex={0}
                    aria-label={_t("spotlight_dialog|search_dialog")}
                    aria-describedby="mx_SpotlightDialog_keyboardPrompt"
                >
                    {content}
                </div>
            </BaseDialog>
        </>
    );
};

const RovingSpotlightDialog: React.FC<IProps> = (props) => {
    return <RovingTabIndexProvider>{() => <SpotlightDialog {...props} />}</RovingTabIndexProvider>;
};

export default RovingSpotlightDialog;
