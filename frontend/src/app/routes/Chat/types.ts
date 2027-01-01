import type {
  ChatAttachmentDTO,
  ChatDirectoryUser,
  ChatQuoteCardDTO,
  UserRole,
} from '@sliding-doors/shared';

export type { ChatAttachmentDTO, ChatDirectoryUser, ChatQuoteCardDTO };

export interface ChatRoomSummary {
  id: string;
  type: 'dm' | 'group';
  title: string;
  peer: {
    id: string;
    fullName: string | null;
    firstName: string;
    email: string;
    role: UserRole;
    isActive: boolean;
  } | null;
  memberCount: number;
  myRole: 'owner' | 'member';
  lastSeq: number;
  lastReadSeq: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  lastSenderName: string | null;
  unreadCount: number;
  mutedUntil: string | null;
  isMuted: boolean;
}

export interface ChatRoomMember {
  userId: string;
  fullName: string | null;
  firstName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  memberRole: 'owner' | 'member';
  joinedAt: string;
}

export interface ChatRoomDetail {
  room: {
    id: string;
    type: 'dm' | 'group';
    name: string | null;
    myRole: 'owner' | 'member';
    canManage: boolean;
    mutedUntil: string | null;
    lastSeq: number;
  };
  members: ChatRoomMember[];
  activeShares: Array<{
    id: string;
    quoteId: string;
    grantedBy: string | null;
    grantedByName: string;
    createdAt: string;
  }>;
}

export interface ChatMessageItem {
  id: string;
  roomId: string;
  seq: number;
  senderId: string | null;
  senderFirstName: string;
  senderRole: UserRole;
  isDeactivated: boolean;
  body: string;
  deletedAt: string | null;
  editedAt: string | null;
  createdAt: string;
  mentionedUserIds: string[];
  extractedLinks: string[];
  attachments: ChatAttachmentDTO[];
  quoteCard: ChatQuoteCardDTO | null;
  quoteCards?: ChatQuoteCardDTO[];
  replyTo: {
    id: string;
    senderFirstName: string;
    body: string;
    deleted: boolean;
  } | null;
}

export interface ChatMediaBundle {
  media: ChatAttachmentDTO[];
  files: ChatAttachmentDTO[];
  links: Array<{
    url: string;
    messageId: string;
    senderFirstName: string;
    createdAt: string;
  }>;
  quotes: Array<{
    messageId: string;
    senderFirstName: string;
    createdAt: string;
    card: ChatQuoteCardDTO;
  }>;
}
