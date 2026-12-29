export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      access_profiles: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_system: boolean
          name: string
          permissions: string[]
          system_key: string | null
          team_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_system?: boolean
          name: string
          permissions?: string[]
          system_key?: string | null
          team_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_system?: boolean
          name?: string
          permissions?: string[]
          system_key?: string | null
          team_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_profiles_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_impersonation_log: {
        Row: {
          admin_id: string
          id: string
          ip: string | null
          reason: string | null
          started_at: string
          target_email: string | null
          target_user_id: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          admin_id: string
          id?: string
          ip?: string | null
          reason?: string | null
          started_at?: string
          target_email?: string | null
          target_user_id: string
          user_agent?: string | null
        }
        Update: {
          admin_id?: string
          id?: string
          ip?: string | null
          reason?: string | null
          started_at?: string
          target_email?: string | null
          target_user_id?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string | null
          id: string
          is_active: boolean
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          permissions: NonNullable<Json>
          team_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          permissions?: NonNullable<Json>
          team_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          permissions?: NonNullable<Json>
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_keys_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      api_logs: {
        Row: {
          api_key_id: string
          created_at: string
          id: string
          method: string
          path: string
          status_code: number
        }
        ComputedFields: never
        Insert: {
          api_key_id: string
          created_at?: string
          id?: string
          method: string
          path: string
          status_code: number
        }
        Update: {
          api_key_id?: string
          created_at?: string
          id?: string
          method?: string
          path?: string
          status_code?: number
        }
        Relationships: [
          {
            foreignKeyName: "api_logs_api_key_id_fkey"
            columns: ["api_key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      app_feature_flags: {
        Row: {
          enabled: boolean
          key: string
          rollout: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          key: string
          rollout?: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          key?: string
          rollout?: string
          updated_at?: string
        }
        Relationships: []
      }
      app_user_connections: {
        Row: {
          connection_key_ciphertext: string
          connector_id: string
          created_at: string
          id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connection_key_ciphertext: string
          connector_id: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connection_key_ciphertext?: string
          connector_id?: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      board_agent_action_receipts: {
        Row: {
          action: string
          board_id: string
          call_id: string
          created_at: string
          result: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          board_id: string
          call_id: string
          created_at?: string
          result: NonNullable<Json>
          user_id?: string
        }
        Update: {
          action?: string
          board_id?: string
          call_id?: string
          created_at?: string
          result?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_agent_action_receipts_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      board_approval_notify_settings: {
        Row: {
          approval_type: string
          board_id: string
          created_at: string
          id: string
          include_creator: boolean
          mode: string
          recipient_ids: string[]
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          approval_type: string
          board_id: string
          created_at?: string
          id?: string
          include_creator?: boolean
          mode?: string
          recipient_ids?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          approval_type?: string
          board_id?: string
          created_at?: string
          id?: string
          include_creator?: boolean
          mode?: string
          recipient_ids?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "board_approval_notify_settings_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      board_artifacts: {
        Row: {
          adr_number: number | null
          adr_status: string | null
          auto_generated: boolean
          board_id: string
          content: string | null
          created_at: string
          created_by: string
          file_name: string | null
          file_path: string | null
          file_size: number | null
          id: string
          is_template: boolean
          kind: string
          mime_type: string | null
          related_demand_ids: string[]
          source: string
          sprint_id: string | null
          superseded_by: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adr_number?: number | null
          adr_status?: string | null
          auto_generated?: boolean
          board_id: string
          content?: string | null
          created_at?: string
          created_by: string
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          id?: string
          is_template?: boolean
          kind?: string
          mime_type?: string | null
          related_demand_ids?: string[]
          source?: string
          sprint_id?: string | null
          superseded_by?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          adr_number?: number | null
          adr_status?: string | null
          auto_generated?: boolean
          board_id?: string
          content?: string | null
          created_at?: string
          created_by?: string
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          id?: string
          is_template?: boolean
          kind?: string
          mime_type?: string | null
          related_demand_ids?: string[]
          source?: string
          sprint_id?: string | null
          superseded_by?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_artifacts_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_artifacts_sprint_id_fkey"
            columns: ["sprint_id"]
            isOneToOne: false
            referencedRelation: "board_sprints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_artifacts_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "board_artifacts"
            referencedColumns: ["id"]
          },
        ]
      }
      board_cache_versions: {
        Row: {
          board_id: string
          demands_version: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          demands_version?: number
          updated_at?: string
        }
        Update: {
          board_id?: string
          demands_version?: number
          updated_at?: string
        }
        Relationships: []
      }
      board_github_link_secrets: {
        Row: {
          created_at: string
          link_id: string
          webhook_secret_ciphertext: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          link_id: string
          webhook_secret_ciphertext: string
        }
        Update: {
          created_at?: string
          link_id?: string
          webhook_secret_ciphertext?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_github_link_secrets_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: true
            referencedRelation: "board_github_links"
            referencedColumns: ["id"]
          },
        ]
      }
      board_github_links: {
        Row: {
          board_id: string
          connected_by: string
          created_at: string
          hook_id: number | null
          id: string
          last_error: string | null
          last_synced_at: string | null
          open_status_id: string | null
          repo_full_name: string
          repo_html_url: string | null
          repo_id: number
          state: string
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          connected_by: string
          created_at?: string
          hook_id?: number | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          open_status_id?: string | null
          repo_full_name: string
          repo_html_url?: string | null
          repo_id: number
          state?: string
          team_id: string
          updated_at?: string
        }
        Update: {
          board_id?: string
          connected_by?: string
          created_at?: string
          hook_id?: number | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          open_status_id?: string | null
          repo_full_name?: string
          repo_html_url?: string | null
          repo_id?: number
          state?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_github_links_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: true
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_github_links_open_status_id_fkey"
            columns: ["open_status_id"]
            isOneToOne: false
            referencedRelation: "demand_statuses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_github_links_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      board_members: {
        Row: {
          added_by: string | null
          board_id: string
          id: string
          joined_at: string
          role: Database["public"]["Enums"]["team_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          board_id: string
          id?: string
          joined_at?: string
          role?: Database["public"]["Enums"]["team_role"]
          user_id: string
        }
        Update: {
          added_by?: string | null
          board_id?: string
          id?: string
          joined_at?: string
          role?: Database["public"]["Enums"]["team_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_members_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_members_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      board_services: {
        Row: {
          board_id: string
          created_at: string
          id: string
          monthly_limit: number
          service_id: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          created_at?: string
          id?: string
          monthly_limit?: number
          service_id: string
        }
        Update: {
          board_id?: string
          created_at?: string
          id?: string
          monthly_limit?: number
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_services_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_services_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      board_sprints: {
        Row: {
          board_id: string
          completed_at: string | null
          created_at: string
          created_by: string
          end_date: string
          goal: string | null
          hidden_status_ids: string[]
          id: string
          name: string
          start_date: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string
          end_date: string
          goal?: string | null
          hidden_status_ids?: string[]
          id?: string
          name: string
          start_date: string
          status?: string
          updated_at?: string
        }
        Update: {
          board_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string
          end_date?: string
          goal?: string | null
          hidden_status_ids?: string[]
          id?: string
          name?: string
          start_date?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_sprints_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      board_statuses: {
        Row: {
          adjustment_type: Database["public"]["Enums"]["adjustment_type"] | null
          board_id: string
          created_at: string
          id: string
          is_active: boolean
          position: number
          status_id: string
          visible_to_roles: string[] | null
        }
        ComputedFields: never
        Insert: {
          adjustment_type?:
            | Database["public"]["Enums"]["adjustment_type"]
            | null
          board_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          position?: number
          status_id: string
          visible_to_roles?: string[] | null
        }
        Update: {
          adjustment_type?:
            | Database["public"]["Enums"]["adjustment_type"]
            | null
          board_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          position?: number
          status_id?: string
          visible_to_roles?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "board_statuses_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_statuses_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "demand_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      board_summary_history: {
        Row: {
          analytics_data: NonNullable<Json>
          board_id: string
          created_at: string
          created_by: string
          id: string
          summary_text: string
        }
        ComputedFields: never
        Insert: {
          analytics_data: NonNullable<Json>
          board_id: string
          created_at?: string
          created_by: string
          id?: string
          summary_text: string
        }
        Update: {
          analytics_data?: NonNullable<Json>
          board_id?: string
          created_at?: string
          created_by?: string
          id?: string
          summary_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_summary_history_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_summary_history_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      board_summary_share_tokens: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string | null
          id: string
          is_active: boolean
          summary_id: string
          token: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          summary_id: string
          token: string
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          summary_id?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_summary_share_tokens_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_summary_share_tokens_summary_id_fkey"
            columns: ["summary_id"]
            isOneToOne: false
            referencedRelation: "board_summary_history"
            referencedColumns: ["id"]
          },
        ]
      }
      board_whatsapp_keywords: {
        Row: {
          board_id: string
          created_at: string
          created_by: string | null
          id: string
          keyword: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          keyword: string
        }
        Update: {
          board_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          keyword?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_whatsapp_keywords_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      boards: {
        Row: {
          created_at: string
          created_by: string
          description: string | null
          id: string
          is_default: boolean | null
          kanban_cleared_at: string | null
          monthly_demand_limit: number | null
          name: string
          team_id: string
          updated_at: string
          whatsapp_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          is_default?: boolean | null
          kanban_cleared_at?: string | null
          monthly_demand_limit?: number | null
          name: string
          team_id: string
          updated_at?: string
          whatsapp_enabled?: boolean
        }
        Update: {
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          is_default?: boolean | null
          kanban_cleared_at?: string | null
          monthly_demand_limit?: number | null
          name?: string
          team_id?: string
          updated_at?: string
          whatsapp_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "boards_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      contracts: {
        Row: {
          created_at: string
          file_name: string | null
          file_url: string | null
          id: string
          original_content: string | null
          processed_content: string | null
          status: string
          team_id: string
          updated_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name?: string | null
          file_url?: string | null
          id?: string
          original_content?: string | null
          processed_content?: string | null
          status?: string
          team_id: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          file_name?: string | null
          file_url?: string | null
          id?: string
          original_content?: string | null
          processed_content?: string | null
          status?: string
          team_id?: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contracts_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      coupon_redemptions: {
        Row: {
          coupon_id: string
          created_at: string
          id: string
          redeemed_by: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          coupon_id: string
          created_at?: string
          id?: string
          redeemed_by: string
          team_id: string
        }
        Update: {
          coupon_id?: string
          created_at?: string
          id?: string
          redeemed_by?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coupon_redemptions_coupon_id_fkey"
            columns: ["coupon_id"]
            isOneToOne: false
            referencedRelation: "trial_coupons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_redemptions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_approval_notify_settings: {
        Row: {
          approval_type: string
          created_at: string
          created_by: string | null
          demand_id: string
          id: string
          include_creator: boolean
          mode: string
          recipient_ids: string[]
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          approval_type: string
          created_at?: string
          created_by?: string | null
          demand_id: string
          id?: string
          include_creator?: boolean
          mode?: string
          recipient_ids?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          approval_type?: string
          created_at?: string
          created_by?: string | null
          demand_id?: string
          id?: string
          include_creator?: boolean
          mode?: string
          recipient_ids?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demand_approval_notify_settings_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_assignees: {
        Row: {
          assigned_at: string | null
          demand_id: string
          id: string
          is_primary: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string | null
          demand_id: string
          id?: string
          is_primary?: boolean
          user_id: string
        }
        Update: {
          assigned_at?: string | null
          demand_id?: string
          id?: string
          is_primary?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_assignees_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_assignees_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_attachments: {
        Row: {
          created_at: string
          demand_id: string
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id: string
          interaction_id: string | null
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demand_id: string
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id?: string
          interaction_id?: string | null
          uploaded_by: string
        }
        Update: {
          created_at?: string
          demand_id?: string
          file_name?: string
          file_path?: string
          file_size?: number
          file_type?: string
          id?: string
          interaction_id?: string | null
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_attachments_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_attachments_interaction_id_fkey"
            columns: ["interaction_id"]
            isOneToOne: false
            referencedRelation: "demand_interactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_attachments_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_dependencies: {
        Row: {
          created_at: string | null
          demand_id: string
          depends_on_demand_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          demand_id: string
          depends_on_demand_id: string
          id?: string
        }
        Update: {
          created_at?: string | null
          demand_id?: string
          depends_on_demand_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_dependencies_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_dependencies_depends_on_demand_id_fkey"
            columns: ["depends_on_demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_due_date_changes: {
        Row: {
          changed_by: string | null
          created_at: string
          demand_id: string
          id: string
          new_due_date: string | null
          previous_due_date: string | null
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          demand_id: string
          id?: string
          new_due_date?: string | null
          previous_due_date?: string | null
          reason?: string | null
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          demand_id?: string
          id?: string
          new_due_date?: string | null
          previous_due_date?: string | null
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demand_due_date_changes_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_github_issues: {
        Row: {
          board_id: string
          created_at: string
          demand_id: string | null
          html_url: string | null
          id: string
          issue_id: number
          issue_number: number
          issue_state: string
          issue_title: string | null
          link_id: string | null
          pending_reason: string | null
          removed_at: string | null
          repo_full_name: string
          repo_id: number
          synced_at: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          created_at?: string
          demand_id?: string | null
          html_url?: string | null
          id?: string
          issue_id: number
          issue_number: number
          issue_state: string
          issue_title?: string | null
          link_id?: string | null
          pending_reason?: string | null
          removed_at?: string | null
          repo_full_name: string
          repo_id: number
          synced_at?: string
          team_id: string
        }
        Update: {
          board_id?: string
          created_at?: string
          demand_id?: string | null
          html_url?: string | null
          id?: string
          issue_id?: number
          issue_number?: number
          issue_state?: string
          issue_title?: string | null
          link_id?: string | null
          pending_reason?: string | null
          removed_at?: string | null
          repo_full_name?: string
          repo_id?: number
          synced_at?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_github_issues_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_github_issues_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: true
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_github_issues_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "board_github_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_github_issues_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_interactions: {
        Row: {
          channel: string
          content: string | null
          created_at: string
          demand_id: string
          id: string
          interaction_type: string
          metadata: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          channel?: string
          content?: string | null
          created_at?: string
          demand_id: string
          id?: string
          interaction_type: string
          metadata?: Json | null
          user_id: string
        }
        Update: {
          channel?: string
          content?: string | null
          created_at?: string
          demand_id?: string
          id?: string
          interaction_type?: string
          metadata?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_interactions_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_interactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_meeting_participants: {
        Row: {
          calendar_sync_status: string
          created_at: string
          email: string
          google_account_email: string | null
          google_event_id: string | null
          google_response_status: string | null
          id: string
          last_sync_error: string | null
          last_synced_at: string | null
          meeting_id: string
          next_retry_at: string | null
          sync_attempts: number
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          calendar_sync_status?: string
          created_at?: string
          email: string
          google_account_email?: string | null
          google_event_id?: string | null
          google_response_status?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          meeting_id: string
          next_retry_at?: string | null
          sync_attempts?: number
          user_id?: string | null
        }
        Update: {
          calendar_sync_status?: string
          created_at?: string
          email?: string
          google_account_email?: string | null
          google_event_id?: string | null
          google_response_status?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          meeting_id?: string
          next_retry_at?: string | null
          sync_attempts?: number
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demand_meeting_participants_meeting_id_fkey"
            columns: ["meeting_id"]
            isOneToOne: false
            referencedRelation: "demand_meetings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_meeting_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_meetings: {
        Row: {
          create_google_meet: boolean
          created_at: string
          demand_id: string
          ends_at: string
          google_calendar_id: string | null
          google_event_id: string | null
          google_event_url: string | null
          google_ical_uid: string | null
          google_meet_url: string | null
          google_organizer_email: string | null
          id: string
          last_sync_error: string | null
          last_synced_at: string | null
          last_verified_at: string | null
          meet_status: string
          next_retry_at: string | null
          organizer_user_id: string
          starts_at: string
          sync_attempts: number
          sync_status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          create_google_meet?: boolean
          created_at?: string
          demand_id: string
          ends_at: string
          google_calendar_id?: string | null
          google_event_id?: string | null
          google_event_url?: string | null
          google_ical_uid?: string | null
          google_meet_url?: string | null
          google_organizer_email?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          last_verified_at?: string | null
          meet_status?: string
          next_retry_at?: string | null
          organizer_user_id: string
          starts_at: string
          sync_attempts?: number
          sync_status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          create_google_meet?: boolean
          created_at?: string
          demand_id?: string
          ends_at?: string
          google_calendar_id?: string | null
          google_event_id?: string | null
          google_event_url?: string | null
          google_ical_uid?: string | null
          google_meet_url?: string | null
          google_organizer_email?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          last_verified_at?: string | null
          meet_status?: string
          next_retry_at?: string | null
          organizer_user_id?: string
          starts_at?: string
          sync_attempts?: number
          sync_status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_meetings_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: true
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_meetings_organizer_user_id_fkey"
            columns: ["organizer_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_request_attachments: {
        Row: {
          comment_id: string | null
          created_at: string
          demand_request_id: string
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id: string
          subdemand_index: number | null
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          comment_id?: string | null
          created_at?: string
          demand_request_id: string
          file_name: string
          file_path: string
          file_size: number
          file_type: string
          id?: string
          subdemand_index?: number | null
          uploaded_by: string
        }
        Update: {
          comment_id?: string | null
          created_at?: string
          demand_request_id?: string
          file_name?: string
          file_path?: string
          file_size?: number
          file_type?: string
          id?: string
          subdemand_index?: number | null
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_request_attachments_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "demand_request_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_request_attachments_demand_request_id_fkey"
            columns: ["demand_request_id"]
            isOneToOne: false
            referencedRelation: "demand_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_request_attachments_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_request_comments: {
        Row: {
          content: string
          created_at: string
          id: string
          request_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          request_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          request_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_request_comments_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "demand_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_request_submit_blocks: {
        Row: {
          board_id: string | null
          created_at: string
          draft_snapshot: Json | null
          failed_validations: string[]
          form_id: string
          id: string
          path: string | null
          team_id: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          created_at?: string
          draft_snapshot?: Json | null
          failed_validations?: string[]
          form_id: string
          id?: string
          path?: string | null
          team_id?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          board_id?: string | null
          created_at?: string
          draft_snapshot?: Json | null
          failed_validations?: string[]
          form_id?: string
          id?: string
          path?: string | null
          team_id?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      demand_requests: {
        Row: {
          approved_demand_id: string | null
          board_id: string | null
          created_at: string
          created_by: string
          description: string | null
          id: string
          meeting_plan: Json | null
          payment_required: boolean | null
          payment_status: string | null
          priority: string | null
          rejection_reason: string | null
          responded_at: string | null
          responded_by: string | null
          service_id: string | null
          status: string
          subdemands_plan: NonNullable<Json>
          team_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_demand_id?: string | null
          board_id?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          meeting_plan?: Json | null
          payment_required?: boolean | null
          payment_status?: string | null
          priority?: string | null
          rejection_reason?: string | null
          responded_at?: string | null
          responded_by?: string | null
          service_id?: string | null
          status?: string
          subdemands_plan?: NonNullable<Json>
          team_id: string
          title: string
          updated_at?: string
        }
        Update: {
          approved_demand_id?: string | null
          board_id?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          meeting_plan?: Json | null
          payment_required?: boolean | null
          payment_status?: string | null
          priority?: string | null
          rejection_reason?: string | null
          responded_at?: string | null
          responded_by?: string | null
          service_id?: string | null
          status?: string
          subdemands_plan?: NonNullable<Json>
          team_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_requests_approved_demand_id_fkey"
            columns: ["approved_demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_requests_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_requests_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_requests_responded_by_fkey"
            columns: ["responded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_requests_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_requests_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_share_tokens: {
        Row: {
          auto_join_board: boolean
          created_at: string
          created_by: string
          demand_id: string
          expires_at: string | null
          id: string
          is_active: boolean
          token: string
        }
        ComputedFields: never
        Insert: {
          auto_join_board?: boolean
          created_at?: string
          created_by: string
          demand_id: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          token: string
        }
        Update: {
          auto_join_board?: boolean
          created_at?: string
          created_by?: string
          demand_id?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_share_tokens_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_statuses: {
        Row: {
          board_id: string | null
          color: string
          created_at: string
          id: string
          is_system: boolean | null
          name: string
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          color?: string
          created_at?: string
          id?: string
          is_system?: boolean | null
          name: string
        }
        Update: {
          board_id?: string | null
          color?: string
          created_at?: string
          id?: string
          is_system?: boolean | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_statuses_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_subtasks: {
        Row: {
          completed: boolean
          created_at: string
          demand_id: string
          id: string
          sort_order: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed?: boolean
          created_at?: string
          demand_id: string
          id?: string
          sort_order?: number
          title: string
          updated_at?: string
        }
        Update: {
          completed?: boolean
          created_at?: string
          demand_id?: string
          id?: string
          sort_order?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_subtasks_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_templates: {
        Row: {
          board_id: string | null
          created_at: string
          created_by: string
          description_template: string | null
          id: string
          name: string
          priority: string | null
          service_id: string | null
          team_id: string
          title_template: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          created_at?: string
          created_by: string
          description_template?: string | null
          id?: string
          name: string
          priority?: string | null
          service_id?: string | null
          team_id: string
          title_template?: string | null
          updated_at?: string
        }
        Update: {
          board_id?: string | null
          created_at?: string
          created_by?: string
          description_template?: string | null
          id?: string
          name?: string
          priority?: string | null
          service_id?: string | null
          team_id?: string
          title_template?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_templates_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_templates_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demand_templates_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      demand_time_entries: {
        Row: {
          created_at: string
          demand_id: string
          duration_seconds: number | null
          ended_at: string | null
          id: string
          started_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demand_id: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          started_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          demand_id?: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demand_time_entries_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
        ]
      }
      demands: {
        Row: {
          aeiou_origin: Json | null
          archived: boolean
          archived_at: string | null
          assigned_to: string | null
          board_id: string
          board_sequence_number: number | null
          created_at: string
          created_by: string
          delivered_at: string | null
          description: string | null
          due_date: string | null
          effort_points: number
          id: string
          is_overdue: boolean
          last_started_at: string | null
          meet_link: string | null
          original_due_date: string | null
          parent_demand_id: string | null
          priority: string | null
          recurring_demand_id: string | null
          service_id: string | null
          status_changed_at: string | null
          status_changed_by: string | null
          status_id: string
          subdemand_sort_order: number | null
          team_id: string
          time_in_progress_seconds: number | null
          title: string
          trash_expires_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          aeiou_origin?: Json | null
          archived?: boolean
          archived_at?: string | null
          assigned_to?: string | null
          board_id: string
          board_sequence_number?: number | null
          created_at?: string
          created_by: string
          delivered_at?: string | null
          description?: string | null
          due_date?: string | null
          effort_points?: number
          id?: string
          is_overdue?: boolean
          last_started_at?: string | null
          meet_link?: string | null
          original_due_date?: string | null
          parent_demand_id?: string | null
          priority?: string | null
          recurring_demand_id?: string | null
          service_id?: string | null
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_id: string
          subdemand_sort_order?: number | null
          team_id: string
          time_in_progress_seconds?: number | null
          title: string
          trash_expires_at?: string | null
          updated_at?: string
        }
        Update: {
          aeiou_origin?: Json | null
          archived?: boolean
          archived_at?: string | null
          assigned_to?: string | null
          board_id?: string
          board_sequence_number?: number | null
          created_at?: string
          created_by?: string
          delivered_at?: string | null
          description?: string | null
          due_date?: string | null
          effort_points?: number
          id?: string
          is_overdue?: boolean
          last_started_at?: string | null
          meet_link?: string | null
          original_due_date?: string | null
          parent_demand_id?: string | null
          priority?: string | null
          recurring_demand_id?: string | null
          service_id?: string | null
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_id?: string
          subdemand_sort_order?: number | null
          team_id?: string
          time_in_progress_seconds?: number | null
          title?: string
          trash_expires_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demands_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_parent_demand_id_fkey"
            columns: ["parent_demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_recurring_demand_id_fkey"
            columns: ["recurring_demand_id"]
            isOneToOne: false
            referencedRelation: "recurring_demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_status_changed_by_fkey"
            columns: ["status_changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "demand_statuses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demands_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_requests: {
        Row: {
          company: string
          created_at: string
          email: string
          email_error: string | null
          email_status: string
          id: string
          internal_notes: string | null
          message: string | null
          name: string
          phone: string | null
          provider_message_id: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          role: string | null
          source_path: string | null
          status: string
          team_size: string | null
          updated_at: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          company: string
          created_at?: string
          email: string
          email_error?: string | null
          email_status?: string
          id?: string
          internal_notes?: string | null
          message?: string | null
          name: string
          phone?: string | null
          provider_message_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          role?: string | null
          source_path?: string | null
          status?: string
          team_size?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Update: {
          company?: string
          created_at?: string
          email?: string
          email_error?: string | null
          email_status?: string
          id?: string
          internal_notes?: string | null
          message?: string | null
          name?: string
          phone?: string | null
          provider_message_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          role?: string | null
          source_path?: string | null
          status?: string
          team_size?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demo_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_send_log: {
        Row: {
          created_at: string
          dedupe_key: string | null
          error_message: string | null
          event_type: string
          http_status: number | null
          id: string
          message_id: string | null
          metadata: NonNullable<Json>
          provider_message_id: string | null
          recipient_email: string
          recipient_user_id: string | null
          related_entity_id: string | null
          related_entity_type: string | null
          source_function: string | null
          status: string
          subject: string
          template_name: string
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe_key?: string | null
          error_message?: string | null
          event_type?: string
          http_status?: number | null
          id?: string
          message_id?: string | null
          metadata?: NonNullable<Json>
          provider_message_id?: string | null
          recipient_email: string
          recipient_user_id?: string | null
          related_entity_id?: string | null
          related_entity_type?: string | null
          source_function?: string | null
          status: string
          subject: string
          template_name?: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          dedupe_key?: string | null
          error_message?: string | null
          event_type?: string
          http_status?: number | null
          id?: string
          message_id?: string | null
          metadata?: NonNullable<Json>
          provider_message_id?: string | null
          recipient_email?: string
          recipient_user_id?: string | null
          related_entity_id?: string | null
          related_entity_type?: string | null
          source_function?: string | null
          status?: string
          subject?: string
          template_name?: string
          triggered_by?: string | null
        }
        Relationships: []
      }
      fcm_tokens: {
        Row: {
          created_at: string
          device_id: string
          id: string
          last_used_at: string
          token: string
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: string
          last_used_at?: string
          token: string
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: string
          last_used_at?: string
          token?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      finance_audit_log: {
        Row: {
          action: string
          actor_id: string | null
          after_data: Json | null
          before_data: Json | null
          created_at: string
          entity: string
          entity_id: string | null
          id: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          entity: string
          entity_id?: string | null
          id?: string
          team_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          entity?: string
          entity_id?: string | null
          id?: string
          team_id?: string
        }
        Relationships: []
      }
      finance_clients: {
        Row: {
          address_city: string | null
          address_complement: string | null
          address_neighborhood: string | null
          address_number: string | null
          address_state: string | null
          address_street: string | null
          contract_kind: string | null
          created_at: string
          created_by: string | null
          document: string | null
          id: string
          is_active: boolean
          name: string
          note: string | null
          postal_code: string | null
          segment: string | null
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address_city?: string | null
          address_complement?: string | null
          address_neighborhood?: string | null
          address_number?: string | null
          address_state?: string | null
          address_street?: string | null
          contract_kind?: string | null
          created_at?: string
          created_by?: string | null
          document?: string | null
          id?: string
          is_active?: boolean
          name: string
          note?: string | null
          postal_code?: string | null
          segment?: string | null
          team_id: string
          updated_at?: string
        }
        Update: {
          address_city?: string | null
          address_complement?: string | null
          address_neighborhood?: string | null
          address_number?: string | null
          address_state?: string | null
          address_street?: string | null
          contract_kind?: string | null
          created_at?: string
          created_by?: string | null
          document?: string | null
          id?: string
          is_active?: boolean
          name?: string
          note?: string | null
          postal_code?: string | null
          segment?: string | null
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_clients_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_config_presets: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_default: boolean
          margin_target: number
          max_discount: number
          name: string
          tax_rate: number
          team_id: string
          updated_at: string
          variable_rate: number
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_default?: boolean
          margin_target?: number
          max_discount?: number
          name: string
          tax_rate?: number
          team_id: string
          updated_at?: string
          variable_rate?: number
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_default?: boolean
          margin_target?: number
          max_discount?: number
          name?: string
          tax_rate?: number
          team_id?: string
          updated_at?: string
          variable_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "finance_config_presets_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_contract_changes: {
        Row: {
          board_id: string | null
          changed_by: string
          contract_id: string
          created_at: string
          effective_from: string
          id: string
          new_duration: number | null
          new_total: number | null
          new_unit: string | null
          old_duration: number | null
          old_total: number | null
          old_unit: string | null
          project_id: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          changed_by: string
          contract_id: string
          created_at?: string
          effective_from: string
          id?: string
          new_duration?: number | null
          new_total?: number | null
          new_unit?: string | null
          old_duration?: number | null
          old_total?: number | null
          old_unit?: string | null
          project_id: string
          team_id: string
        }
        Update: {
          board_id?: string | null
          changed_by?: string
          contract_id?: string
          created_at?: string
          effective_from?: string
          id?: string
          new_duration?: number | null
          new_total?: number | null
          new_unit?: string | null
          old_duration?: number | null
          old_total?: number | null
          old_unit?: string | null
          project_id?: string
          team_id?: string
        }
        Relationships: []
      }
      finance_contract_type_targets: {
        Row: {
          contract_type_id: string
          created_at: string
          created_by: string | null
          id: string
          margin_target: number
          team_id: string
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          contract_type_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target: number
          team_id: string
          valid_from: string
        }
        Update: {
          contract_type_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target?: number
          team_id?: string
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_contract_type_targets_contract_type_id_fkey"
            columns: ["contract_type_id"]
            isOneToOne: false
            referencedRelation: "finance_contract_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_contract_type_targets_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_contract_types: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          id: string
          name: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          team_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_contract_types_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_converted_shared_expenses: {
        Row: {
          allocation_method: string | null
          allocation_pct: number | null
          amount: number
          competence: string
          converted_at: string
          converted_by: string | null
          description: string | null
          expense_type: string
          id: string
          original: NonNullable<Json>
          team_id: string
        }
        ComputedFields: never
        Insert: {
          allocation_method?: string | null
          allocation_pct?: number | null
          amount: number
          competence: string
          converted_at?: string
          converted_by?: string | null
          description?: string | null
          expense_type: string
          id: string
          original: NonNullable<Json>
          team_id: string
        }
        Update: {
          allocation_method?: string | null
          allocation_pct?: number | null
          amount?: number
          competence?: string
          converted_at?: string
          converted_by?: string | null
          description?: string | null
          expense_type?: string
          id?: string
          original?: NonNullable<Json>
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_converted_shared_expenses_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_demand_attributions: {
        Row: {
          competence: string
          created_at: string
          decided_by: string | null
          demand_id: string
          id: string
          project_id: string | null
          reason: string | null
          status: string
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          competence: string
          created_at?: string
          decided_by?: string | null
          demand_id: string
          id?: string
          project_id?: string | null
          reason?: string | null
          status: string
          team_id: string
          updated_at?: string
        }
        Update: {
          competence?: string
          created_at?: string
          decided_by?: string | null
          demand_id?: string
          id?: string
          project_id?: string | null
          reason?: string | null
          status?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_demand_attributions_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_demand_attributions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_demand_attributions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_employee_costs: {
        Row: {
          competence: string
          created_at: string
          created_by: string
          id: string
          monthly_cost: number
          notes: string | null
          productive_hours: number
          team_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          competence: string
          created_at?: string
          created_by: string
          id?: string
          monthly_cost: number
          notes?: string | null
          productive_hours?: number
          team_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          competence?: string
          created_at?: string
          created_by?: string
          id?: string
          monthly_cost?: number
          notes?: string | null
          productive_hours?: number
          team_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_employee_costs_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_expenses: {
        Row: {
          allocation_board_ids: string[] | null
          allocation_method: string | null
          allocation_pct: number | null
          amount: number
          board_id: string | null
          category: string
          competence: string
          created_at: string
          created_by: string
          description: string
          direct_category: string | null
          expense_type: string
          hours_weight: number | null
          id: string
          project_id: string | null
          supplier: string | null
          team_id: string
          tech_kind: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allocation_board_ids?: string[] | null
          allocation_method?: string | null
          allocation_pct?: number | null
          amount: number
          board_id?: string | null
          category?: string
          competence: string
          created_at?: string
          created_by: string
          description: string
          direct_category?: string | null
          expense_type?: string
          hours_weight?: number | null
          id?: string
          project_id?: string | null
          supplier?: string | null
          team_id: string
          tech_kind?: string | null
          updated_at?: string
        }
        Update: {
          allocation_board_ids?: string[] | null
          allocation_method?: string | null
          allocation_pct?: number | null
          amount?: number
          board_id?: string | null
          category?: string
          competence?: string
          created_at?: string
          created_by?: string
          description?: string
          direct_category?: string | null
          expense_type?: string
          hours_weight?: number | null
          id?: string
          project_id?: string | null
          supplier?: string | null
          team_id?: string
          tech_kind?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_expenses_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expenses_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_expenses_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_member_profiles: {
        Row: {
          created_at: string
          created_by: string
          id: string
          kind: string
          notes: string | null
          team_id: string
          updated_at: string
          user_id: string
          valid_from: string
          valid_to: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          kind: string
          notes?: string | null
          team_id: string
          updated_at?: string
          user_id: string
          valid_from?: string
          valid_to?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          kind?: string
          notes?: string | null
          team_id?: string
          updated_at?: string
          user_id?: string
          valid_from?: string
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_member_profiles_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_member_rate_versions: {
        Row: {
          benefits: number
          benefits_detail: Json | null
          charges: number
          charges_detail: Json | null
          created_at: string
          created_by: string | null
          employment_kind: string | null
          hourly_rate: number
          id: string
          input_mode: string
          monthly_cost: number | null
          notes: string | null
          productive_hours: number
          salary: number
          team_id: string
          updated_at: string
          user_id: string
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          benefits?: number
          benefits_detail?: Json | null
          charges?: number
          charges_detail?: Json | null
          created_at?: string
          created_by?: string | null
          employment_kind?: string | null
          hourly_rate?: number
          id?: string
          input_mode?: string
          monthly_cost?: never
          notes?: string | null
          productive_hours: number
          salary?: number
          team_id: string
          updated_at?: string
          user_id: string
          valid_from: string
        }
        Update: {
          benefits?: number
          benefits_detail?: Json | null
          charges?: number
          charges_detail?: Json | null
          created_at?: string
          created_by?: string | null
          employment_kind?: string | null
          hourly_rate?: number
          id?: string
          input_mode?: string
          monthly_cost?: never
          notes?: string | null
          productive_hours?: number
          salary?: number
          team_id?: string
          updated_at?: string
          user_id?: string
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_member_rate_versions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_member_rates: {
        Row: {
          created_at: string
          created_by: string
          id: string
          monthly_cost: number
          productive_hours: number
          team_id: string
          updated_at: string
          updated_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          monthly_cost: number
          productive_hours: number
          team_id: string
          updated_at?: string
          updated_by?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          monthly_cost?: number
          productive_hours?: number
          team_id?: string
          updated_at?: string
          updated_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_member_rates_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_performance_cost_targets: {
        Row: {
          performance_id: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          performance_id: string
          version_id: string
        }
        Update: {
          performance_id?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_performance_cost_targets_performance_id_fkey"
            columns: ["performance_id"]
            isOneToOne: false
            referencedRelation: "team_performances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_performance_cost_targets_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "finance_performance_cost_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_performance_cost_versions: {
        Row: {
          cost_id: string
          created_at: string
          created_by: string | null
          id: string
          monthly_amount: number
          recurring: boolean
          updated_at: string
          updated_by: string | null
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          cost_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          monthly_amount: number
          recurring?: boolean
          updated_at?: string
          updated_by?: string | null
          valid_from: string
        }
        Update: {
          cost_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          monthly_amount?: number
          recurring?: boolean
          updated_at?: string
          updated_by?: string | null
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_performance_cost_versions_cost_id_fkey"
            columns: ["cost_id"]
            isOneToOne: false
            referencedRelation: "finance_performance_costs"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_performance_costs: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          team_id: string
          updated_at: string
          updated_by: string | null
          valid_to: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          team_id: string
          updated_at?: string
          updated_by?: string | null
          valid_to?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          team_id?: string
          updated_at?: string
          updated_by?: string | null
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_performance_costs_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_period_adjustments: {
        Row: {
          amount: number
          board_id: string
          created_at: string
          created_by: string
          id: string
          period_id: string
          reason: string
          target: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          board_id: string
          created_at?: string
          created_by: string
          id?: string
          period_id: string
          reason: string
          target: string
          team_id: string
        }
        Update: {
          amount?: number
          board_id?: string
          created_at?: string
          created_by?: string
          id?: string
          period_id?: string
          reason?: string
          target?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_period_adjustments_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_period_adjustments_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "finance_periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_period_adjustments_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_period_snapshots: {
        Row: {
          allocated_expenses: number
          allocations: NonNullable<Json>
          board_id: string
          board_name: string
          competence: string
          direct_expenses: number
          gross: number
          hours_planned: number
          hours_realized: number
          hours_without_cost: number
          id: string
          margin_target: number
          period_id: string
          tax: number
          team_cost: number
          team_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_expenses?: number
          allocations?: NonNullable<Json>
          board_id: string
          board_name: string
          competence: string
          direct_expenses?: number
          gross?: number
          hours_planned?: number
          hours_realized?: number
          hours_without_cost?: number
          id?: string
          margin_target?: number
          period_id: string
          tax?: number
          team_cost?: number
          team_id: string
        }
        Update: {
          allocated_expenses?: number
          allocations?: NonNullable<Json>
          board_id?: string
          board_name?: string
          competence?: string
          direct_expenses?: number
          gross?: number
          hours_planned?: number
          hours_realized?: number
          hours_without_cost?: number
          id?: string
          margin_target?: number
          period_id?: string
          tax?: number
          team_cost?: number
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_period_snapshots_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_period_snapshots_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "finance_periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_period_snapshots_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_periods: {
        Row: {
          checklist: NonNullable<Json>
          closed_at: string
          closed_by: string
          competence: string
          id: string
          operation_data: Json | null
          rules_version: number
          settings: NonNullable<Json>
          status: string
          team_id: string
          totals: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          checklist?: NonNullable<Json>
          closed_at?: string
          closed_by: string
          competence: string
          id?: string
          operation_data?: Json | null
          rules_version?: number
          settings?: NonNullable<Json>
          status?: string
          team_id: string
          totals?: NonNullable<Json>
        }
        Update: {
          checklist?: NonNullable<Json>
          closed_at?: string
          closed_by?: string
          competence?: string
          id?: string
          operation_data?: Json | null
          rules_version?: number
          settings?: NonNullable<Json>
          status?: string
          team_id?: string
          totals?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "finance_periods_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_permissions: {
        Row: {
          board_id: string | null
          granted_at: string
          granted_by: string
          id: string
          permission: string
          revoked_at: string | null
          revoked_by: string | null
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          granted_at?: string
          granted_by: string
          id?: string
          permission: string
          revoked_at?: string | null
          revoked_by?: string | null
          team_id: string
          user_id: string
        }
        Update: {
          board_id?: string | null
          granted_at?: string
          granted_by?: string
          id?: string
          permission?: string
          revoked_at?: string | null
          revoked_by?: string | null
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_permissions_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_permissions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_project_settings: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          margin_target: number
          project_id: string
          tax_rate: number
          team_id: string
          updated_at: string
          valid_from: string
          variable_rate: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target: number
          project_id: string
          tax_rate: number
          team_id: string
          updated_at?: string
          valid_from: string
          variable_rate?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target?: number
          project_id?: string
          tax_rate?: number
          team_id?: string
          updated_at?: string
          valid_from?: string
          variable_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "finance_project_settings_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_project_snapshots: {
        Row: {
          competence: string
          created_at: string
          data: NonNullable<Json>
          id: string
          period_id: string
          project_id: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          competence: string
          created_at?: string
          data: NonNullable<Json>
          id?: string
          period_id: string
          project_id: string
          team_id: string
        }
        Update: {
          competence?: string
          created_at?: string
          data?: NonNullable<Json>
          id?: string
          period_id?: string
          project_id?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_project_snapshots_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "finance_periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_project_snapshots_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_project_targets: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          margin_target: number
          project_id: string
          reason: string | null
          team_id: string
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target: number
          project_id: string
          reason?: string | null
          team_id: string
          valid_from: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          margin_target?: number
          project_id?: string
          reason?: string | null
          team_id?: string
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_project_targets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_project_targets_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_revenues: {
        Row: {
          billing_model: string | null
          board_id: string | null
          competence: string
          contract_duration: number | null
          contract_id: string | null
          contract_start: string | null
          contract_total: number | null
          contract_unit: string | null
          created_at: string
          created_by: string
          description: string | null
          due_date: string | null
          gross_amount: number
          id: string
          parent_contract_id: string | null
          project_id: string | null
          realized_at: string | null
          status: string
          tax_rate: number | null
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_model?: string | null
          board_id?: string | null
          competence: string
          contract_duration?: number | null
          contract_id?: string | null
          contract_start?: string | null
          contract_total?: number | null
          contract_unit?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          due_date?: string | null
          gross_amount: number
          id?: string
          parent_contract_id?: string | null
          project_id?: string | null
          realized_at?: string | null
          status?: string
          tax_rate?: number | null
          team_id: string
          updated_at?: string
        }
        Update: {
          billing_model?: string | null
          board_id?: string | null
          competence?: string
          contract_duration?: number | null
          contract_id?: string | null
          contract_start?: string | null
          contract_total?: number | null
          contract_unit?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          due_date?: string | null
          gross_amount?: number
          id?: string
          parent_contract_id?: string | null
          project_id?: string | null
          realized_at?: string | null
          status?: string
          tax_rate?: number | null
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_revenues_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_revenues_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_revenues_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_scenarios: {
        Row: {
          board_id: string
          client_id: string | null
          client_label: string
          competence: string
          contract_type_id: string | null
          created_at: string
          created_by: string
          direct_expenses: number
          direct_other: number
          direct_tech: number
          direct_third: number
          discount_pct: number
          gross: number
          id: string
          margin_target: number
          name: string
          planned_hours: number
          shared_costs: number
          tax_rate: number
          team_cost: number
          team_id: string
          updated_at: string
          variable_rate: number
        }
        ComputedFields: never
        Insert: {
          board_id: string
          client_id?: string | null
          client_label?: string
          competence: string
          contract_type_id?: string | null
          created_at?: string
          created_by?: string
          direct_expenses?: number
          direct_other?: number
          direct_tech?: number
          direct_third?: number
          discount_pct?: number
          gross?: number
          id?: string
          margin_target?: number
          name: string
          planned_hours?: number
          shared_costs?: number
          tax_rate?: number
          team_cost?: number
          team_id: string
          updated_at?: string
          variable_rate?: number
        }
        Update: {
          board_id?: string
          client_id?: string | null
          client_label?: string
          competence?: string
          contract_type_id?: string | null
          created_at?: string
          created_by?: string
          direct_expenses?: number
          direct_other?: number
          direct_tech?: number
          direct_third?: number
          discount_pct?: number
          gross?: number
          id?: string
          margin_target?: number
          name?: string
          planned_hours?: number
          shared_costs?: number
          tax_rate?: number
          team_cost?: number
          team_id?: string
          updated_at?: string
          variable_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "finance_scenarios_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_scenarios_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "finance_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_scenarios_contract_type_id_fkey"
            columns: ["contract_type_id"]
            isOneToOne: false
            referencedRelation: "finance_contract_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_scenarios_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_settings: {
        Row: {
          board_id: string | null
          id: string
          margin_target: number
          tax_rate: number
          team_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          id?: string
          margin_target?: number
          tax_rate?: number
          team_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          board_id?: string | null
          id?: string
          margin_target?: number
          tax_rate?: number
          team_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "finance_settings_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "finance_settings_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_team_costs: {
        Row: {
          cost_type: string
          created_at: string
          created_by: string | null
          id: string
          monthly_amount: number
          team_id: string
          updated_at: string
          updated_by: string | null
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          cost_type: string
          created_at?: string
          created_by?: string | null
          id?: string
          monthly_amount: number
          team_id: string
          updated_at?: string
          updated_by?: string | null
          valid_from: string
        }
        Update: {
          cost_type?: string
          created_at?: string
          created_by?: string | null
          id?: string
          monthly_amount?: number
          team_id?: string
          updated_at?: string
          updated_by?: string | null
          valid_from?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_team_costs_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_team_defaults: {
        Row: {
          allocation_pct: number
          created_at: string
          created_by: string | null
          hourly_cost: number
          id: string
          margin_target: number
          max_discount: number
          tax_rate: number
          team_id: string
          updated_at: string
          valid_from: string
          variable_rate: number
        }
        ComputedFields: never
        Insert: {
          allocation_pct?: number
          created_at?: string
          created_by?: string | null
          hourly_cost?: number
          id?: string
          margin_target?: number
          max_discount?: number
          tax_rate?: number
          team_id: string
          updated_at?: string
          valid_from: string
          variable_rate?: number
        }
        Update: {
          allocation_pct?: number
          created_at?: string
          created_by?: string | null
          hourly_cost?: number
          id?: string
          margin_target?: number
          max_discount?: number
          tax_rate?: number
          team_id?: string
          updated_at?: string
          valid_from?: string
          variable_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "finance_team_defaults_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      github_webhook_deliveries: {
        Row: {
          delivery_id: string
          link_id: string | null
          received_at: string
        }
        ComputedFields: never
        Insert: {
          delivery_id: string
          link_id?: string | null
          received_at?: string
        }
        Update: {
          delivery_id?: string
          link_id?: string | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "github_webhook_deliveries_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "board_github_links"
            referencedColumns: ["id"]
          },
        ]
      }
      google_calendar_connections: {
        Row: {
          connected_at: string | null
          created_at: string
          disconnected_at: string | null
          google_account_email: string | null
          google_account_id: string | null
          last_error: string | null
          refresh_token_encrypted: string | null
          scopes: string[]
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string | null
          created_at?: string
          disconnected_at?: string | null
          google_account_email?: string | null
          google_account_id?: string | null
          last_error?: string | null
          refresh_token_encrypted?: string | null
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string | null
          created_at?: string
          disconnected_at?: string | null
          google_account_email?: string | null
          google_account_id?: string | null
          last_error?: string | null
          refresh_token_encrypted?: string | null
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      google_calendar_rollout_users: {
        Row: {
          created_at: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          note?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      google_calendar_tokens: {
        Row: {
          access_token: string
          created_at: string | null
          id: string
          refresh_token: string
          token_expires_at: string
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_token: string
          created_at?: string | null
          id?: string
          refresh_token: string
          token_expires_at: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          access_token?: string
          created_at?: string | null
          id?: string
          refresh_token?: string
          token_expires_at?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      google_oauth_states: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          redirect_path: string | null
          state_hash: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string
          id?: string
          redirect_path?: string | null
          state_hash: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          redirect_path?: string | null
          state_hash?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      mcp_idempotency_keys: {
        Row: {
          created_at: string
          expires_at: string
          idempotency_key: string
          operation: string
          request_hash: string
          result: NonNullable<Json>
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string
          idempotency_key: string
          operation: string
          request_hash: string
          result: NonNullable<Json>
          team_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          idempotency_key?: string
          operation?: string
          request_hash?: string
          result?: NonNullable<Json>
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_idempotency_keys_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_idempotency_keys_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      member_access_profiles: {
        Row: {
          all_projects: boolean
          assigned_at: string
          assigned_by: string | null
          id: string
          profile_id: string
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          all_projects?: boolean
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          profile_id: string
          team_id: string
          user_id: string
        }
        Update: {
          all_projects?: boolean
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          profile_id?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_access_profiles_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "access_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_access_profiles_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      member_access_project_scope: {
        Row: {
          assignment_id: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          project_id: string
        }
        Update: {
          assignment_id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_access_project_scope_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "member_access_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_access_project_scope_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      note_share_tokens: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string | null
          id: string
          is_active: boolean
          note_id: string
          token: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          note_id: string
          token: string
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          note_id?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_share_tokens_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_share_tokens_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
        ]
      }
      note_shares: {
        Row: {
          created_at: string
          id: string
          note_id: string
          permission: Database["public"]["Enums"]["note_share_permission"]
          shared_by_user_id: string
          shared_with_user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          note_id: string
          permission?: Database["public"]["Enums"]["note_share_permission"]
          shared_by_user_id: string
          shared_with_user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          note_id?: string
          permission?: Database["public"]["Enums"]["note_share_permission"]
          shared_by_user_id?: string
          shared_with_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_shares_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_shares_shared_by_user_id_fkey"
            columns: ["shared_by_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_shares_shared_with_user_id_fkey"
            columns: ["shared_with_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      note_tags: {
        Row: {
          color: string | null
          created_at: string
          created_by: string
          id: string
          name: string
          team_id: string
        }
        ComputedFields: never
        Insert: {
          color?: string | null
          created_at?: string
          created_by: string
          id?: string
          name: string
          team_id: string
        }
        Update: {
          color?: string | null
          created_at?: string
          created_by?: string
          id?: string
          name?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_tags_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_tags_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          archived: boolean
          content: string | null
          cover_url: string | null
          created_at: string
          created_by: string
          icon: string | null
          id: string
          is_public: boolean
          parent_id: string | null
          tags: string[] | null
          team_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          content?: string | null
          cover_url?: string | null
          created_at?: string
          created_by: string
          icon?: string | null
          id?: string
          is_public?: boolean
          parent_id?: string | null
          tags?: string[] | null
          team_id: string
          title?: string
          updated_at?: string
        }
        Update: {
          archived?: boolean
          content?: string | null
          cover_url?: string | null
          created_at?: string
          created_by?: string
          icon?: string | null
          id?: string
          is_public?: boolean
          parent_id?: string | null
          tags?: string[] | null
          team_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string | null
          id: string
          link: string | null
          message: string
          read: boolean | null
          title: string
          type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          link?: string | null
          message: string
          read?: boolean | null
          title: string
          type?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          link?: string | null
          message?: string
          read?: boolean | null
          title?: string
          type?: string | null
          user_id?: string
        }
        Relationships: []
      }
      password_reset_codes: {
        Row: {
          attempts: number
          code_hash: string
          created_at: string
          email: string
          expires_at: string
          id: string
          used: boolean
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          code_hash: string
          created_at?: string
          email: string
          expires_at: string
          id?: string
          used?: boolean
        }
        Update: {
          attempts?: number
          code_hash?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          used?: boolean
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount_cents: number
          created_at: string | null
          demand_id: string | null
          demand_request_id: string | null
          id: string
          paid_at: string | null
          status: string
          stripe_checkout_session_id: string | null
          stripe_payment_intent_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string | null
          demand_id?: string | null
          demand_request_id?: string | null
          id?: string
          paid_at?: string | null
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          amount_cents?: number
          created_at?: string | null
          demand_id?: string | null
          demand_request_id?: string | null
          id?: string
          paid_at?: string | null
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_demand_request_id_fkey"
            columns: ["demand_request_id"]
            isOneToOne: false
            referencedRelation: "demand_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          billing_period: string
          created_at: string | null
          currency: string
          description: string | null
          features: Json | null
          id: string
          is_active: boolean | null
          max_boards: number | null
          max_demands_per_month: number | null
          max_members: number | null
          max_notes: number | null
          max_services: number | null
          max_teams: number | null
          name: string
          price_cents: number
          price_cents_monthly: number
          price_cents_yearly: number
          promo_price_cents_monthly: number | null
          promo_price_cents_yearly: number | null
          slug: string
          sort_order: number | null
        }
        ComputedFields: never
        Insert: {
          billing_period?: string
          created_at?: string | null
          currency?: string
          description?: string | null
          features?: Json | null
          id?: string
          is_active?: boolean | null
          max_boards?: number | null
          max_demands_per_month?: number | null
          max_members?: number | null
          max_notes?: number | null
          max_services?: number | null
          max_teams?: number | null
          name: string
          price_cents?: number
          price_cents_monthly?: number
          price_cents_yearly?: number
          promo_price_cents_monthly?: number | null
          promo_price_cents_yearly?: number | null
          slug: string
          sort_order?: number | null
        }
        Update: {
          billing_period?: string
          created_at?: string | null
          currency?: string
          description?: string | null
          features?: Json | null
          id?: string
          is_active?: boolean | null
          max_boards?: number | null
          max_demands_per_month?: number | null
          max_members?: number | null
          max_notes?: number | null
          max_services?: number | null
          max_teams?: number | null
          name?: string
          price_cents?: number
          price_cents_monthly?: number
          price_cents_yearly?: number
          promo_price_cents_monthly?: number | null
          promo_price_cents_yearly?: number | null
          slug?: string
          sort_order?: number | null
        }
        Relationships: []
      }
      platform_api_keys: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string | null
          id: string
          is_active: boolean
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          permissions: NonNullable<Json>
          revoked_at: string | null
          revoked_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          permissions?: NonNullable<Json>
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          permissions?: NonNullable<Json>
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_api_keys_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_api_keys_revoked_by_fkey"
            columns: ["revoked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_api_logs: {
        Row: {
          api_key_id: string
          created_at: string
          id: string
          method: string
          path: string
          status_code: number
        }
        ComputedFields: never
        Insert: {
          api_key_id: string
          created_at?: string
          id?: string
          method: string
          path: string
          status_code: number
        }
        Update: {
          api_key_id?: string
          created_at?: string
          id?: string
          method?: string
          path?: string
          status_code?: number
        }
        Relationships: [
          {
            foreignKeyName: "platform_api_logs_api_key_id_fkey"
            columns: ["api_key_id"]
            isOneToOne: false
            referencedRelation: "platform_api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_events: {
        Row: {
          aggregate_id: string
          aggregate_type: string
          attempts: number
          created_at: string | null
          event_type: string
          id: string
          last_error: string | null
          next_retry_at: string | null
          payload: NonNullable<Json>
          processed_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          aggregate_id: string
          aggregate_type: string
          attempts?: number
          created_at?: string | null
          event_type: string
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          status?: string
        }
        Update: {
          aggregate_id?: string
          aggregate_type?: string
          attempts?: number
          created_at?: string | null
          event_type?: string
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          status?: string
        }
        Relationships: []
      }
      platform_releases: {
        Row: {
          approval_note: string | null
          approval_status: string
          approved_at: string | null
          approved_by: string | null
          commit_sha: string | null
          created_at: string
          deployment_id: string | null
          id: string
          processed_at: string | null
          published_at: string | null
          release_key: string
          source: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approval_note?: string | null
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          commit_sha?: string | null
          created_at?: string
          deployment_id?: string | null
          id?: string
          processed_at?: string | null
          published_at?: string | null
          release_key: string
          source?: string
          status?: string
          updated_at?: string
        }
        Update: {
          approval_note?: string | null
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          commit_sha?: string | null
          created_at?: string
          deployment_id?: string | null
          id?: string
          processed_at?: string | null
          published_at?: string | null
          release_key?: string
          source?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          banner_gradient: string | null
          banner_url: string | null
          bio: string | null
          city: string | null
          created_at: string
          default_whatsapp_board_id: string | null
          email: string | null
          full_name: string
          github_url: string | null
          id: string
          is_demand_history_public: boolean
          job_title: string | null
          linkedin_url: string | null
          location: string | null
          needs_password_reset: boolean
          phone: string | null
          profile_visibility: NonNullable<Json>
          state: string | null
          timezone: string | null
          trial_ends_at: string | null
          updated_at: string
          website: string | null
          whatsapp_phone: string | null
          whatsapp_verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          banner_gradient?: string | null
          banner_url?: string | null
          bio?: string | null
          city?: string | null
          created_at?: string
          default_whatsapp_board_id?: string | null
          email?: string | null
          full_name: string
          github_url?: string | null
          id: string
          is_demand_history_public?: boolean
          job_title?: string | null
          linkedin_url?: string | null
          location?: string | null
          needs_password_reset?: boolean
          phone?: string | null
          profile_visibility?: NonNullable<Json>
          state?: string | null
          timezone?: string | null
          trial_ends_at?: string | null
          updated_at?: string
          website?: string | null
          whatsapp_phone?: string | null
          whatsapp_verified_at?: string | null
        }
        Update: {
          avatar_url?: string | null
          banner_gradient?: string | null
          banner_url?: string | null
          bio?: string | null
          city?: string | null
          created_at?: string
          default_whatsapp_board_id?: string | null
          email?: string | null
          full_name?: string
          github_url?: string | null
          id?: string
          is_demand_history_public?: boolean
          job_title?: string | null
          linkedin_url?: string | null
          location?: string | null
          needs_password_reset?: boolean
          phone?: string | null
          profile_visibility?: NonNullable<Json>
          state?: string | null
          timezone?: string | null
          trial_ends_at?: string | null
          updated_at?: string
          website?: string | null
          whatsapp_phone?: string | null
          whatsapp_verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_default_whatsapp_board_id_fkey"
            columns: ["default_whatsapp_board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      project_boards: {
        Row: {
          board_id: string
          created_at: string
          created_by: string
          id: string
          project_id: string
          team_id: string
          updated_at: string
          valid_from: string
          valid_to: string | null
        }
        ComputedFields: never
        Insert: {
          board_id: string
          created_at?: string
          created_by?: string
          id?: string
          project_id: string
          team_id: string
          updated_at?: string
          valid_from?: string
          valid_to?: string | null
        }
        Update: {
          board_id?: string
          created_at?: string
          created_by?: string
          id?: string
          project_id?: string
          team_id?: string
          updated_at?: string
          valid_from?: string
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "project_boards_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_boards_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_boards_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      project_demands: {
        Row: {
          added_at: string
          demand_id: string
          id: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          demand_id: string
          id?: string
          project_id: string
        }
        Update: {
          added_at?: string
          demand_id?: string
          id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_demands_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_demands_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_member_exits: {
        Row: {
          exclusive_from: string | null
          left_on: string
          project_id: string
          reason: string | null
          removed_at: string
          removed_by: string | null
          team_id: string
          user_id: string
          was_exclusive: boolean
        }
        ComputedFields: never
        Insert: {
          exclusive_from?: string | null
          left_on: string
          project_id: string
          reason?: string | null
          removed_at?: string
          removed_by?: string | null
          team_id: string
          user_id: string
          was_exclusive?: boolean
        }
        Update: {
          exclusive_from?: string | null
          left_on?: string
          project_id?: string
          reason?: string | null
          removed_at?: string
          removed_by?: string | null
          team_id?: string
          user_id?: string
          was_exclusive?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "project_member_exits_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_member_exits_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      project_members: {
        Row: {
          added_at: string
          added_by: string | null
          exclusive_from: string | null
          exclusive_note: string | null
          is_exclusive: boolean
          project_id: string
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string | null
          exclusive_from?: string | null
          exclusive_note?: string | null
          is_exclusive?: boolean
          project_id: string
          team_id: string
          user_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          exclusive_from?: string | null
          exclusive_note?: string | null
          is_exclusive?: boolean
          project_id?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_shares: {
        Row: {
          id: string
          permission: string
          project_id: string
          shared_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          permission?: string
          project_id: string
          shared_at?: string
          user_id: string
        }
        Update: {
          id?: string
          permission?: string
          project_id?: string
          shared_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_shares_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_shares_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      project_status_history: {
        Row: {
          changed_at: string
          changed_by: string | null
          effective_at: string
          id: string
          project_id: string
          reason: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          effective_at?: string
          id?: string
          project_id: string
          reason?: string | null
          status: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          effective_at?: string
          id?: string
          project_id?: string
          reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_status_history_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          board_id: string | null
          client_id: string | null
          color: string
          contract_type_id: string | null
          created_at: string
          created_by: string
          finance_enabled: boolean
          finance_preset_id: string | null
          id: string
          integration_key: string
          is_pro_bono: boolean
          marketing_budget: number | null
          marketing_budget_source: string | null
          name: string
          performance_id: string | null
          pro_bono_reason: string | null
          source_scenario_id: string | null
          status: string
          team_id: string
          unit_external_id: string | null
          updated_at: string
          validity_end: string | null
          validity_start: string | null
        }
        ComputedFields: never
        Insert: {
          board_id?: string | null
          client_id?: string | null
          color?: string
          contract_type_id?: string | null
          created_at?: string
          created_by: string
          finance_enabled?: boolean
          finance_preset_id?: string | null
          id?: string
          integration_key?: string
          is_pro_bono?: boolean
          marketing_budget?: number | null
          marketing_budget_source?: string | null
          name: string
          performance_id?: string | null
          pro_bono_reason?: string | null
          source_scenario_id?: string | null
          status?: string
          team_id: string
          unit_external_id?: string | null
          updated_at?: string
          validity_end?: string | null
          validity_start?: string | null
        }
        Update: {
          board_id?: string | null
          client_id?: string | null
          color?: string
          contract_type_id?: string | null
          created_at?: string
          created_by?: string
          finance_enabled?: boolean
          finance_preset_id?: string | null
          id?: string
          integration_key?: string
          is_pro_bono?: boolean
          marketing_budget?: number | null
          marketing_budget_source?: string | null
          name?: string
          performance_id?: string | null
          pro_bono_reason?: string | null
          source_scenario_id?: string | null
          status?: string
          team_id?: string
          unit_external_id?: string | null
          updated_at?: string
          validity_end?: string | null
          validity_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "projects_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "finance_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_contract_type_id_fkey"
            columns: ["contract_type_id"]
            isOneToOne: false
            referencedRelation: "finance_contract_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_finance_preset_id_fkey"
            columns: ["finance_preset_id"]
            isOneToOne: false
            referencedRelation: "finance_config_presets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_performance_id_fkey"
            columns: ["performance_id"]
            isOneToOne: false
            referencedRelation: "team_performances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_source_scenario_id_fkey"
            columns: ["source_scenario_id"]
            isOneToOne: false
            referencedRelation: "finance_scenarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      recurring_demands: {
        Row: {
          assignee_ids: string[] | null
          board_id: string
          created_at: string
          created_by: string
          day_of_month: number | null
          description: string | null
          end_date: string | null
          frequency: string
          id: string
          is_active: boolean
          last_generated_at: string | null
          next_run_date: string
          priority: string | null
          service_id: string | null
          start_date: string
          status_id: string
          team_id: string
          title: string
          updated_at: string
          weekdays: number[] | null
        }
        ComputedFields: never
        Insert: {
          assignee_ids?: string[] | null
          board_id: string
          created_at?: string
          created_by: string
          day_of_month?: number | null
          description?: string | null
          end_date?: string | null
          frequency: string
          id?: string
          is_active?: boolean
          last_generated_at?: string | null
          next_run_date: string
          priority?: string | null
          service_id?: string | null
          start_date: string
          status_id: string
          team_id: string
          title: string
          updated_at?: string
          weekdays?: number[] | null
        }
        Update: {
          assignee_ids?: string[] | null
          board_id?: string
          created_at?: string
          created_by?: string
          day_of_month?: number | null
          description?: string | null
          end_date?: string | null
          frequency?: string
          id?: string
          is_active?: boolean
          last_generated_at?: string | null
          next_run_date?: string
          priority?: string | null
          service_id?: string | null
          start_date?: string
          status_id?: string
          team_id?: string
          title?: string
          updated_at?: string
          weekdays?: number[] | null
        }
        Relationships: [
          {
            foreignKeyName: "recurring_demands_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_demands_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_demands_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "demand_statuses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_demands_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      release_deliveries: {
        Row: {
          announcement_key: string
          attempts: number
          channel: string
          created_at: string | null
          id: string
          last_error: string | null
          next_retry_at: string | null
          priority: string
          release_feature_id: string
          sent_at: string | null
          status: string
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          announcement_key: string
          attempts?: number
          channel: string
          created_at?: string | null
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          priority: string
          release_feature_id: string
          sent_at?: string | null
          status?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          announcement_key?: string
          attempts?: number
          channel?: string
          created_at?: string | null
          id?: string
          last_error?: string | null
          next_retry_at?: string | null
          priority?: string
          release_feature_id?: string
          sent_at?: string | null
          status?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "release_deliveries_release_feature_id_fkey"
            columns: ["release_feature_id"]
            isOneToOne: false
            referencedRelation: "release_features"
            referencedColumns: ["id"]
          },
        ]
      }
      release_detection_log: {
        Row: {
          checked_at: string
          error: string | null
          id: string
          prod_url: string | null
          release_id: string | null
          release_key: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          error?: string | null
          id?: string
          prod_url?: string | null
          release_id?: string | null
          release_key?: string | null
          status: string
        }
        Update: {
          checked_at?: string
          error?: string | null
          id?: string
          prod_url?: string | null
          release_id?: string | null
          release_key?: string | null
          status?: string
        }
        Relationships: []
      }
      release_features: {
        Row: {
          announcement_key: string
          audience_scope: string
          board_id: string | null
          board_roles: string[] | null
          created_at: string | null
          cta_label: string | null
          cta_path: string | null
          email_body: string | null
          email_enabled: boolean
          feature_key: string
          global_roles: string[] | null
          id: string
          image_url: string | null
          inapp_enabled: boolean
          priority: string
          processed_at: string | null
          release_id: string
          status: string
          summary: string
          team_id: string | null
          team_roles: string[] | null
          title: string
        }
        ComputedFields: never
        Insert: {
          announcement_key: string
          audience_scope?: string
          board_id?: string | null
          board_roles?: string[] | null
          created_at?: string | null
          cta_label?: string | null
          cta_path?: string | null
          email_body?: string | null
          email_enabled?: boolean
          feature_key: string
          global_roles?: string[] | null
          id?: string
          image_url?: string | null
          inapp_enabled?: boolean
          priority?: string
          processed_at?: string | null
          release_id: string
          status?: string
          summary: string
          team_id?: string | null
          team_roles?: string[] | null
          title: string
        }
        Update: {
          announcement_key?: string
          audience_scope?: string
          board_id?: string | null
          board_roles?: string[] | null
          created_at?: string | null
          cta_label?: string | null
          cta_path?: string | null
          email_body?: string | null
          email_enabled?: boolean
          feature_key?: string
          global_roles?: string[] | null
          id?: string
          image_url?: string | null
          inapp_enabled?: boolean
          priority?: string
          processed_at?: string | null
          release_id?: string
          status?: string
          summary?: string
          team_id?: string | null
          team_roles?: string[] | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "release_features_release_id_fkey"
            columns: ["release_id"]
            isOneToOne: false
            referencedRelation: "platform_releases"
            referencedColumns: ["id"]
          },
        ]
      }
      search_documents: {
        Row: {
          board_id: string
          content: string
          content_hash: string
          created_at: string
          embedding: string | null
          entity_id: string
          entity_type: string
          id: string
          metadata: NonNullable<Json>
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          content: string
          content_hash: string
          created_at?: string
          embedding?: string | null
          entity_id: string
          entity_type: string
          id?: string
          metadata?: NonNullable<Json>
          title: string
          updated_at?: string
        }
        Update: {
          board_id?: string
          content?: string
          content_hash?: string
          created_at?: string
          embedding?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          metadata?: NonNullable<Json>
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "search_documents_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      service_catalog_items: {
        Row: {
          area_key: string
          area_name: string
          area_order: number
          catalog_key: string
          created_at: string
          description: string | null
          hours_max: number | null
          hours_min: number | null
          hours_unit: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          area_key: string
          area_name: string
          area_order: number
          catalog_key: string
          created_at?: string
          description?: string | null
          hours_max?: number | null
          hours_min?: number | null
          hours_unit?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          area_key?: string
          area_name?: string
          area_order?: number
          catalog_key?: string
          created_at?: string
          description?: string | null
          hours_max?: number | null
          hours_min?: number | null
          hours_unit?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      services: {
        Row: {
          behavior: string
          board_id: string | null
          catalog_key: string | null
          created_at: string
          created_by: string
          description: string | null
          estimated_hours: number
          hours_max: number | null
          hours_min: number | null
          hours_unit: string | null
          id: string
          is_active: boolean
          is_catalog: boolean
          is_folder: boolean
          name: string
          parent_id: string | null
          price_cents: number
          sort_order: number
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          behavior?: string
          board_id?: string | null
          catalog_key?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          estimated_hours?: number
          hours_max?: number | null
          hours_min?: number | null
          hours_unit?: string | null
          id?: string
          is_active?: boolean
          is_catalog?: boolean
          is_folder?: boolean
          name: string
          parent_id?: string | null
          price_cents?: number
          sort_order?: number
          team_id: string
          updated_at?: string
        }
        Update: {
          behavior?: string
          board_id?: string | null
          catalog_key?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          estimated_hours?: number
          hours_max?: number | null
          hours_min?: number | null
          hours_unit?: string | null
          id?: string
          is_active?: boolean
          is_catalog?: boolean
          is_folder?: boolean
          name?: string
          parent_id?: string | null
          price_cents?: number
          sort_order?: number
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "services_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "services_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "services_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      sprint_demands: {
        Row: {
          added_at: string
          added_by: string | null
          demand_id: string
          id: string
          sprint_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string | null
          demand_id: string
          id?: string
          sprint_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          demand_id?: string
          id?: string
          sprint_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sprint_demands_demand_id_fkey"
            columns: ["demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sprint_demands_sprint_id_fkey"
            columns: ["sprint_id"]
            isOneToOne: false
            referencedRelation: "board_sprints"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean | null
          created_at: string | null
          current_period_end: string | null
          current_period_start: string
          id: string
          plan_id: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          team_id: string
          trial_ends_at: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string
          id?: string
          plan_id: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          team_id: string
          trial_ends_at?: string | null
          updated_at?: string | null
        }
        Update: {
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string
          id?: string
          plan_id?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          team_id?: string
          trial_ends_at?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: true
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_holidays: {
        Row: {
          created_at: string
          date: string
          id: string
          name: string
          team_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date: string
          id?: string
          name: string
          team_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          date?: string
          id?: string
          name?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_holidays_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_join_requests: {
        Row: {
          id: string
          message: string | null
          requested_at: string
          responded_at: string | null
          responded_by: string | null
          status: string
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          message?: string | null
          requested_at?: string
          responded_at?: string | null
          responded_by?: string | null
          status?: string
          team_id: string
          user_id: string
        }
        Update: {
          id?: string
          message?: string | null
          requested_at?: string
          responded_at?: string | null
          responded_by?: string | null
          status?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_join_requests_responded_by_fkey"
            columns: ["responded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_join_requests_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_join_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      team_members: {
        Row: {
          id: string
          joined_at: string
          member_kind: string
          position_id: string | null
          role: Database["public"]["Enums"]["team_role"]
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          joined_at?: string
          member_kind?: string
          position_id?: string | null
          role?: Database["public"]["Enums"]["team_role"]
          team_id: string
          user_id: string
        }
        Update: {
          id?: string
          joined_at?: string
          member_kind?: string
          position_id?: string | null
          role?: Database["public"]["Enums"]["team_role"]
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "team_positions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_members_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      team_performance_members: {
        Row: {
          added_at: string
          added_by: string | null
          performance_id: string
          team_member_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string | null
          performance_id: string
          team_member_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          performance_id?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_performance_members_performance_id_fkey"
            columns: ["performance_id"]
            isOneToOne: false
            referencedRelation: "team_performances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_performance_members_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      team_performances: {
        Row: {
          color: string
          created_at: string
          created_by: string
          description: string | null
          id: string
          legacy_position_id: string | null
          name: string
          team_id: string
          text_color: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          legacy_position_id?: string | null
          name: string
          team_id: string
          text_color?: string
        }
        Update: {
          color?: string
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          legacy_position_id?: string | null
          name?: string
          team_id?: string
          text_color?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_performances_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_positions: {
        Row: {
          color: string
          created_at: string
          created_by: string
          description: string | null
          id: string
          name: string
          team_id: string
          text_color: string | null
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          name: string
          team_id: string
          text_color?: string | null
        }
        Update: {
          color?: string
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          name?: string
          team_id?: string
          text_color?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "team_positions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          access_code: string
          active: boolean | null
          contract_end_date: string | null
          contract_start_date: string | null
          created_at: string
          created_by: string
          description: string | null
          id: string
          monthly_demand_limit: number | null
          name: string
          scope_description: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_code: string
          active?: boolean | null
          contract_end_date?: string | null
          contract_start_date?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          monthly_demand_limit?: number | null
          name: string
          scope_description?: string | null
          updated_at?: string
        }
        Update: {
          access_code?: string
          active?: boolean | null
          contract_end_date?: string | null
          contract_start_date?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          monthly_demand_limit?: number | null
          name?: string
          scope_description?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      test_email_log: {
        Row: {
          created_at: string
          error_message: string | null
          http_status: number | null
          id: string
          provider_message_id: string | null
          raw_response: Json | null
          recipient_email: string
          scenario: string
          status: string
          subject: string
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          http_status?: number | null
          id?: string
          provider_message_id?: string | null
          raw_response?: Json | null
          recipient_email: string
          scenario: string
          status: string
          subject: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          error_message?: string | null
          http_status?: number | null
          id?: string
          provider_message_id?: string | null
          raw_response?: Json | null
          recipient_email?: string
          scenario?: string
          status?: string
          subject?: string
          triggered_by?: string | null
        }
        Relationships: []
      }
      trial_coupons: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          description: string | null
          expires_at: string | null
          id: string
          is_active: boolean
          max_uses: number
          plan_id: string
          times_used: number
          trial_days: number
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_uses?: number
          plan_id: string
          times_used?: number
          trial_days?: number
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_uses?: number
          plan_id?: string
          times_used?: number
          trial_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "trial_coupons_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_records: {
        Row: {
          boards_count: number | null
          created_at: string | null
          demands_created: number | null
          id: string
          members_count: number | null
          notes_count: number | null
          period_end: string
          period_start: string
          storage_bytes: number | null
          team_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          boards_count?: number | null
          created_at?: string | null
          demands_created?: number | null
          id?: string
          members_count?: number | null
          notes_count?: number | null
          period_end: string
          period_start: string
          storage_bytes?: number | null
          team_id: string
          updated_at?: string | null
        }
        Update: {
          boards_count?: number | null
          created_at?: string | null
          demands_created?: number | null
          id?: string
          members_count?: number | null
          notes_count?: number | null
          period_end?: string
          period_start?: string
          storage_bytes?: number | null
          team_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "usage_records_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      user_absences: {
        Row: {
          created_at: string
          ends_on: string
          id: string
          note: string | null
          starts_on: string
          team_id: string
          type: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_on: string
          id?: string
          note?: string | null
          starts_on: string
          team_id: string
          type: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          ends_on?: string
          id?: string
          note?: string | null
          starts_on?: string
          team_id?: string
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_absences_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_absences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_board_ai_insights: {
        Row: {
          board_id: string
          created_at: string
          expires_at: string
          generated_at: string
          id: string
          insights: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          board_id: string
          created_at?: string
          expires_at: string
          generated_at?: string
          id?: string
          insights: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          board_id?: string
          created_at?: string
          expires_at?: string
          generated_at?: string
          id?: string
          insights?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_board_ai_insights_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          created_at: string
          id: string
          preference_key: string
          preference_value: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          preference_key: string
          preference_value?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          preference_key?: string
          preference_value?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_work_schedules: {
        Row: {
          created_at: string
          end_time: string
          id: string
          is_enabled: boolean
          start_time: string
          team_id: string
          updated_at: string
          user_id: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_time: string
          id?: string
          is_enabled?: boolean
          start_time: string
          team_id: string
          updated_at?: string
          user_id: string
          weekday: number
        }
        Update: {
          created_at?: string
          end_time?: string
          id?: string
          is_enabled?: boolean
          start_time?: string
          team_id?: string
          updated_at?: string
          user_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "user_work_schedules_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_work_schedules_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_logs: {
        Row: {
          created_at: string
          event: string
          id: string
          payload: Json | null
          response_body: string | null
          response_status: number | null
          subscription_id: string
          success: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          id?: string
          payload?: Json | null
          response_body?: string | null
          response_status?: number | null
          subscription_id: string
          success?: boolean
        }
        Update: {
          created_at?: string
          event?: string
          id?: string
          payload?: Json | null
          response_body?: string | null
          response_status?: number | null
          subscription_id?: string
          success?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "webhook_logs_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "webhook_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_subscriptions: {
        Row: {
          created_at: string
          created_by: string
          events: string[]
          id: string
          is_active: boolean
          last_triggered_at: string | null
          secret_hash: string
          secret_prefix: string
          team_id: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          events?: string[]
          id?: string
          is_active?: boolean
          last_triggered_at?: string | null
          secret_hash: string
          secret_prefix: string
          team_id: string
          updated_at?: string
          url: string
        }
        Update: {
          created_at?: string
          created_by?: string
          events?: string[]
          id?: string
          is_active?: boolean
          last_triggered_at?: string | null
          secret_hash?: string
          secret_prefix?: string
          team_id?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_subscriptions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_subscriptions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_inbound_logs: {
        Row: {
          ai_extraction: Json | null
          created_at: string
          created_demand_id: string | null
          created_request_id: string | null
          error: string | null
          from_phone: string
          id: string
          matched_board_id: string | null
          matched_user_id: string | null
          raw_message: string | null
          status: string
          to_phone: string | null
        }
        ComputedFields: never
        Insert: {
          ai_extraction?: Json | null
          created_at?: string
          created_demand_id?: string | null
          created_request_id?: string | null
          error?: string | null
          from_phone: string
          id?: string
          matched_board_id?: string | null
          matched_user_id?: string | null
          raw_message?: string | null
          status?: string
          to_phone?: string | null
        }
        Update: {
          ai_extraction?: Json | null
          created_at?: string
          created_demand_id?: string | null
          created_request_id?: string | null
          error?: string | null
          from_phone?: string
          id?: string
          matched_board_id?: string | null
          matched_user_id?: string | null
          raw_message?: string | null
          status?: string
          to_phone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_inbound_logs_created_demand_id_fkey"
            columns: ["created_demand_id"]
            isOneToOne: false
            referencedRelation: "demands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_inbound_logs_created_request_id_fkey"
            columns: ["created_request_id"]
            isOneToOne: false
            referencedRelation: "demand_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_inbound_logs_matched_board_id_fkey"
            columns: ["matched_board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_phone_codes: {
        Row: {
          attempts: number
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          phone: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          phone: string
          user_id: string
        }
        Update: {
          attempts?: number
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          phone?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _finance_allocated_people: {
        Args: { _comp: string; _team_id: string }
        Returns: Json
      }
      _finance_allocations: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          amount: number
          board_id: string
          competence: string
          expense_id: string
          share: number
        }[]
      }
      _finance_board_pro_bono_only: {
        Args: { _board_id: string }
        Returns: boolean
      }
      _finance_close_checklist: {
        Args: { _month: string; _team_id: string }
        Returns: Json
      }
      _finance_legacy_project: {
        Args: { _board: string; _comp: string }
        Returns: string
      }
      _finance_member_cost: {
        Args: { _month: string; _team_id: string; _user_id: string }
        Returns: {
          monthly_cost: number
          productive_hours: number
        }[]
      }
      _finance_member_kind: {
        Args: { _comp: string; _team_id: string; _user_id: string }
        Returns: string
      }
      _finance_operation_outside_live: {
        Args: { _comp: string; _team: string }
        Returns: Json
      }
      _finance_overview_all: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          allocated_expenses: number
          board_id: string
          board_name: string
          competence: string
          direct_expenses: number
          gross: number
          hours_planned: number
          hours_realized: number
          hours_without_cost: number
          margin_target: number
          tax: number
          team_cost: number
        }[]
      }
      _finance_performance_cost_share: {
        Args: { _comp: string; _team_id: string }
        Returns: Json
      }
      _finance_project_active_days: {
        Args: { _comp: string; _project_id: string }
        Returns: number
      }
      _finance_project_hours: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          board_id: string
          competence: string
          demand_id: string
          hours: number
          project_id: string
        }[]
      }
      _finance_project_month: {
        Args: {
          _competence: string
          _perf?: Json
          _project_id: string
          _share?: Json
          _staff?: Json
        }
        Returns: Json
      }
      _finance_project_month_live: {
        Args: {
          _competence: string
          _perf_in?: Json
          _project_id: string
          _share_in?: Json
          _staff_in?: Json
        }
        Returns: Json
      }
      _finance_project_off: {
        Args: { _comp: string; _project_id: string }
        Returns: boolean
      }
      _finance_project_rates: {
        Args: { _comp: string; _project_id: string; _team_id: string }
        Returns: {
          margin_target: number
          tax_rate: number
          variable_rate: number
        }[]
      }
      _finance_project_staffing: {
        Args: { _comp: string; _team_id: string }
        Returns: {
          dedicated: boolean
          monthly_cost: number
          productive_hours: number
          project_id: string
          share: number
          user_id: string
        }[]
      }
      _finance_project_start: { Args: { _project_id: string }; Returns: string }
      _finance_team_cost_share: {
        Args: { _comp: string; _team_id: string }
        Returns: Json
      }
      _finance_team_rates: {
        Args: { _comp: string; _team_id: string }
        Returns: {
          margin_target: number
          tax_rate: number
          variable_rate: number
        }[]
      }
      _finance_time_slices: {
        Args: { _competence: string; _team_id: string }
        Returns: {
          capped_hours: number
          demand_id: string
          entry_id: string
          hours: number
          is_running: boolean
          is_split: boolean
          overlapped: boolean
          raw_hours: number
          user_id: string
        }[]
      }
      _project_active_in_month: {
        Args: { _comp: string; _project_id: string }
        Returns: boolean
      }
      _project_billing_recipients: {
        Args: { _project_id: string }
        Returns: {
          user_id: string
        }[]
      }
      _sp_month: { Args: { _ts: string }; Returns: string }
      _sp_month_start: { Args: { _d: string }; Returns: string }
      admin_finance_scopes: {
        Args: Record<PropertyKey, never>
        Returns: {
          board_ids: string[]
          finance_enabled: boolean
          kind: string
          name: string
          scope_id: string
          team_id: string
          team_name: string
        }[]
      }
      apply_github_issue: {
        Args: {
          _body: string
          _html_url: string
          _issue_id: number
          _issue_number: number
          _link_id: string
          _quiet?: boolean
          _state: string
          _title: string
        }
        Returns: Json
      }
      approve_demand_request: {
        Args: {
          p_assignee_ids?: string[]
          p_due_date?: string
          p_request_id: string
        }
        Returns: Json
      }
      assign_access_profile: {
        Args: {
          _all_projects: boolean
          _profile_id: string
          _project_ids: string[]
          _team_id: string
          _user_id: string
        }
        Returns: string
      }
      assign_board_pending_to_project: {
        Args: { _board_id: string; _competence: string; _project_id: string }
        Returns: number
      }
      assign_demand_project: {
        Args: { _competence: string; _demand_id: string; _project_id: string }
        Returns: undefined
      }
      attachment_object_state: {
        Args: { p_attachment_id: string }
        Returns: Json
      }
      board_demand_facts: {
        Args: { p_board_id: string; p_tz?: string }
        Returns: {
          age_days: number
          assignee_ids: string[]
          board_sequence_number: number
          code: string
          created_at: string
          created_by: string
          created_by_name: string
          created_on: string
          days_late: number
          days_overdue: number
          delivered_at: string
          delivered_estimated: boolean
          delivered_on: string
          delivery_days: number
          delivery_state: string
          due_in_days: number
          due_on: string
          effort_points: number
          follower_names: string[]
          has_due: boolean
          id: string
          is_adjustment: boolean
          is_backlog: boolean
          is_delivered: boolean
          is_due_soon: boolean
          is_overdue_now: boolean
          is_requests_stage: boolean
          is_subdemand: boolean
          parent_demand_id: string
          priority: string
          reschedule_count: number
          responsible_id: string
          responsible_name: string
          service_id: string
          service_name: string
          stage_color: string
          stage_name: string
          stage_position: number
          time_seconds: number
          title: string
        }[]
      }
      board_entry_status_id: { Args: { _board_id: string }; Returns: string }
      bump_board_demands_version: {
        Args: { _board_id: string }
        Returns: undefined
      }
      can_access_demand: {
        Args: { _demand_id: string; _user_id: string }
        Returns: boolean
      }
      can_change_project_performance: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_demand: { Args: { _team_id: string }; Returns: boolean }
      can_create_demand_with_service: {
        Args: { _board_id: string; _service_id: string }
        Returns: boolean
      }
      can_delete_project: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_board_sprints: {
        Args: { _board_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_note: {
        Args: { _note_id: string; _user_id: string }
        Returns: boolean
      }
      can_link_project_board: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_demand_assignees: {
        Args: { _demand_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_finance_access: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_project: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      can_read_finance_structure: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_demand_channel: {
        Args: { _channel: string; _demand_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_finance_board: {
        Args: { _board_id: string; _team_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_project: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      check_access_code_exists: { Args: { code: string }; Returns: boolean }
      check_plan_limit: {
        Args: { _resource: string; _team_id: string }
        Returns: Json
      }
      check_subscription_limit: {
        Args: { _resource_type: string; _team_id: string }
        Returns: boolean
      }
      clear_board_kanban: { Args: { _board_id: string }; Returns: string }
      clear_password_reset_required: {
        Args: { _email: string }
        Returns: undefined
      }
      complete_sprint: {
        Args: { _carry_to?: string; _sprint_id: string }
        Returns: number
      }
      convert_subdemand_to_request: {
        Args: { p_demand_id: string }
        Returns: string
      }
      create_approval_notifications: {
        Args: {
          p_demand_id: string
          p_link?: string
          p_message: string
          p_recipient_ids: string[]
          p_title: string
          p_type?: string
        }
        Returns: number
      }
      create_board_membership_notification: {
        Args: {
          p_board_id: string
          p_link?: string
          p_message: string
          p_title: string
          p_type?: string
          p_user_id: string
        }
        Returns: string
      }
      create_board_with_services: {
        Args: {
          p_description?: string
          p_members?: Json
          p_name: string
          p_services?: Json
          p_stages?: Json
          p_team_id: string
        }
        Returns: {
          created_at: string
          created_by: string
          description: string | null
          id: string
          is_default: boolean | null
          kanban_cleared_at: string | null
          monthly_demand_limit: number | null
          name: string
          team_id: string
          updated_at: string
          whatsapp_enabled: boolean
        }
        SetofOptions: {
          from: "*"
          to: "boards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_demand_with_assignees: {
        Args: {
          p_demand: Json
          p_follower_user_ids?: string[]
          p_responsible_user_id: string
        }
        Returns: Json
      }
      create_demand_with_subdemands: {
        Args: { p_dependencies?: Json; p_parent: Json; p_subdemands?: Json }
        Returns: Json
      }
      create_finance_api_key: {
        Args: { _name: string; _team_id: string }
        Returns: string
      }
      create_platform_api_key: { Args: { _name: string }; Returns: string }
      deactivate_board_stage: {
        Args: { _board_status_id: string; _target_status_id: string }
        Returns: number
      }
      delete_access_profile: { Args: { _id: string }; Returns: undefined }
      delete_project: { Args: { _project_id: string }; Returns: undefined }
      duplicate_demand: {
        Args: {
          p_demand_id: string
          p_new_due_date?: string
          p_subdemand_due_dates?: Json
        }
        Returns: Json
      }
      email_exists: { Args: { _email: string }; Returns: boolean }
      execute_board_agent_action: {
        Args: {
          p_action: string
          p_board_id: string
          p_call_id: string
          p_payload: Json
        }
        Returns: Json
      }
      expire_projects_by_validity: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      export_finance_scenarios: {
        Args: { _ids: string[]; _team_id: string }
        Returns: Json
      }
      finance_add_adjustment: {
        Args: {
          _amount: number
          _board_id: string
          _period_id: string
          _reason: string
          _target: string
        }
        Returns: string
      }
      finance_amend_contract: {
        Args: {
          _contract_id: string
          _duration: number
          _effective_from: string
          _rows: Json
          _total: number
          _unit: string
        }
        Returns: undefined
      }
      finance_api_v1_page: {
        Args: {
          _competence: string
          _cursor: string
          _limit: number
          _team_id: string
        }
        Returns: Json
      }
      finance_assign_demand: {
        Args: { _competence: string; _demand_id: string; _project_id: string }
        Returns: undefined
      }
      finance_auto_attribute_demand: {
        Args: { _competence: string; _demand_id: string }
        Returns: undefined
      }
      finance_autolink_project_board: {
        Args: { _board: string; _project: string }
        Returns: undefined
      }
      finance_close_period: {
        Args: { _month: string; _team_id: string }
        Returns: string
      }
      finance_close_preview: {
        Args: { _month: string; _team_id: string }
        Returns: Json
      }
      finance_convert_shared_expense: {
        Args: { _expense_id: string }
        Returns: Json
      }
      finance_delete_contract: {
        Args: { _contract_id: string }
        Returns: number
      }
      finance_delete_ended_performance_cost: {
        Args: { _cost_id: string }
        Returns: undefined
      }
      finance_end_performance_cost: {
        Args: { _cost_id: string; _end_from: string }
        Returns: undefined
      }
      finance_freeze_member_costs: {
        Args: { _month: string; _team_id: string }
        Returns: undefined
      }
      finance_import_project_data: {
        Args: { _payload: Json; _project_id: string }
        Returns: Json
      }
      finance_pending_demands: {
        Args: { _competence: string; _team_id: string }
        Returns: {
          board_id: string
          board_name: string
          demand_id: string
          reason: string
          title: string
        }[]
      }
      finance_people_gaps: {
        Args: { _competence: string; _team_id: string }
        Returns: {
          hours: number
          missing_cost: boolean
          missing_kind: boolean
          name: string
          user_id: string
        }[]
      }
      finance_reattribute_demand_all_months: {
        Args: { _demand_id: string }
        Returns: undefined
      }
      finance_remove_project_member: {
        Args: {
          _left_on?: string
          _project_id: string
          _reason?: string
          _user_id: string
        }
        Returns: string
      }
      finance_save_global_contract: {
        Args: {
          _contract_id: string
          _delivery: string
          _description: string
          _parent: string
          _project_id: string
          _rows: Json
          _signed: string
          _total: number
        }
        Returns: string
      }
      finance_save_performance_cost: {
        Args: {
          _cost_id: string
          _monthly_amount: number
          _name: string
          _performance_ids: string[]
          _team_id: string
          _valid_from: string
        }
        Returns: string
      }
      finance_save_performance_cost_recurrence: {
        Args: {
          _cost_id: string
          _monthly_amount: number
          _name: string
          _performance_ids: string[]
          _recurring: boolean
          _team_id: string
          _valid_from: string
        }
        Returns: string
      }
      finance_team_hourly_cost: {
        Args: { _month: string; _team_id: string }
        Returns: Json
      }
      get_board_metrics: {
        Args: {
          p_board_id: string
          p_from?: string
          p_member_id?: string
          p_to?: string
          p_tz?: string
        }
        Returns: Json
      }
      get_board_role: {
        Args: { _board_id: string; _user_id: string }
        Returns: Database["public"]["Enums"]["team_role"]
      }
      get_board_service_demand_count: {
        Args: { _board_id: string; _service_id: string }
        Returns: number
      }
      get_check_deadlines_cron_token: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_finance_allocation: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          allocation_method: string
          amount: number
          board_id: string
          board_name: string
          competence: string
          description: string
          expense_id: string
          expense_type: string
          share: number
          total: number
        }[]
      }
      get_finance_overview: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          allocated_expenses: number
          board_id: string
          board_name: string
          competence: string
          direct_expenses: number
          gross: number
          hours_planned: number
          hours_realized: number
          hours_without_cost: number
          margin_target: number
          tax: number
          team_cost: number
        }[]
      }
      get_finance_people: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          board_id: string
          board_name: string
          competence: string
          cost: number
          full_name: string
          hours: number
          monthly_cost: number
          productive_hours: number
          user_id: string
        }[]
      }
      get_google_calendar_connection_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          available: boolean
          connected_at: string
          enabled: boolean
          google_account_email: string
          needs_reconsent: boolean
          scopes: string[]
          status: string
          updated_at: string
        }[]
      }
      get_join_request_profiles: {
        Args: { request_team_id: string }
        Returns: {
          avatar_url: string
          email: string
          full_name: string
          id: string
        }[]
      }
      get_monthly_demand_count: {
        Args: { _month: number; _team_id: string; _year: number }
        Returns: number
      }
      get_my_deletable_project_ids: {
        Args: { _team_id: string }
        Returns: string[]
      }
      get_my_finance_access: { Args: { _team_id: string }; Returns: Json }
      get_my_manageable_project_ids: {
        Args: { _team_id: string }
        Returns: string[]
      }
      get_my_module_access: { Args: { _team_id: string }; Returns: Json }
      get_performance_cost_share: {
        Args: { _competence: string; _team_id: string }
        Returns: Json
      }
      get_pro_bono_applicable_allocation: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          amount: number
          competence: string
          project_id: string
        }[]
      }
      get_project_billing_recipients: {
        Args: { _project_id: string }
        Returns: string[]
      }
      get_project_board_demands: {
        Args: { _board_id: string; _project_id: string }
        Returns: Json
      }
      get_project_board_links: { Args: { _project_id: string }; Returns: Json }
      get_project_direct_costs: {
        Args: { _from: string; _project_id: string; _to: string }
        Returns: {
          amount: number
          board_id: string
          competence: string
          created_at: string
          created_by: string
          description: string
          direct_category: string
          id: string
          legacy: boolean
          supplier: string
          tech_kind: string
        }[]
      }
      get_project_finance_overview: {
        Args: { _from: string; _project_id: string; _to: string }
        Returns: Json
      }
      get_project_hours_costs: {
        Args: { _competence: string; _project_id: string }
        Returns: Json
      }
      get_project_hours_diagnostics: {
        Args: { _project_id: string }
        Returns: Json
      }
      get_project_margin_target: {
        Args: { _comp: string; _project_id: string }
        Returns: Json
      }
      get_project_pending_hours: {
        Args: { _competence: string; _project_id: string }
        Returns: Json
      }
      get_project_performance_info: {
        Args: { _project_id: string }
        Returns: Json
      }
      get_recurring_demands_cron_token: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_release_detection_cron_token: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_request_meeting_readiness: {
        Args: { p_request_id: string }
        Returns: Json
      }
      get_shared_board_summary: { Args: { p_token: string }; Returns: Json }
      get_shared_staff_reconciliation: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: Json
      }
      get_team_active_plan: {
        Args: { _team_id: string }
        Returns: {
          billing_period: string
          created_at: string | null
          currency: string
          description: string | null
          features: Json | null
          id: string
          is_active: boolean | null
          max_boards: number | null
          max_demands_per_month: number | null
          max_members: number | null
          max_notes: number | null
          max_services: number | null
          max_teams: number | null
          name: string
          price_cents: number
          price_cents_monthly: number
          price_cents_yearly: number
          promo_price_cents_monthly: number | null
          promo_price_cents_yearly: number | null
          slug: string
          sort_order: number | null
        }
        SetofOptions: {
          from: "*"
          to: "plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_team_allocated_people: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: Json
      }
      get_team_availability: {
        Args: { p_at?: string; p_team_id: string }
        Returns: {
          absence_ends_on: string
          absence_starts_on: string
          absence_type: string
          available_now: boolean
          holiday_name: string
          next_available_at: string
          status: string
          status_label: string
          user_id: string
          work_end_time: string
          work_start_time: string
        }[]
      }
      get_team_board_project_map: { Args: { _team_id: string }; Returns: Json }
      get_team_by_access_code: {
        Args: { code: string }
        Returns: {
          created_at: string
          description: string
          id: string
          name: string
        }[]
      }
      get_team_cost_share: {
        Args: { _competence: string; _team_id: string }
        Returns: Json
      }
      get_team_hours_diagnostics: { Args: { _team_id: string }; Returns: Json }
      get_team_performance_staff: {
        Args: { _team_id: string }
        Returns: {
          full_name: string
          performance_id: string
          user_id: string
        }[]
      }
      get_team_plan: {
        Args: { _team_id: string }
        Returns: {
          billing_period: string
          created_at: string | null
          currency: string
          description: string | null
          features: Json | null
          id: string
          is_active: boolean | null
          max_boards: number | null
          max_demands_per_month: number | null
          max_members: number | null
          max_notes: number | null
          max_services: number | null
          max_teams: number | null
          name: string
          price_cents: number
          price_cents_monthly: number
          price_cents_yearly: number
          promo_price_cents_monthly: number | null
          promo_price_cents_yearly: number | null
          slug: string
          sort_order: number | null
        }
        SetofOptions: {
          from: "*"
          to: "plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_team_plan_vs_actual: {
        Args: {
          _from: string
          _project_id?: string
          _team_id: string
          _to: string
        }
        Returns: Json
      }
      get_team_projects_finance: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: Json
      }
      get_team_projects_hours: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: {
          finance_enabled: boolean
          hours_registered: number
          name: string
          project_id: string
          status: string
        }[]
      }
      get_team_projects_setup: { Args: { _team_id: string }; Returns: Json }
      get_team_revenue_summary: {
        Args: { _month: string; _team_id: string }
        Returns: Json
      }
      get_team_revenue_summary_range: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: Json
      }
      get_team_unattributed_summary: {
        Args: { _from: string; _team_id: string; _to: string }
        Returns: Json
      }
      get_user_board_ids: { Args: { _user_id: string }; Returns: string[] }
      get_user_id_by_email: { Args: { _email: string }; Returns: string }
      get_user_project_demand_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_user_team_ids: { Args: { _user_id: string }; Returns: string[] }
      grant_finance_permission: {
        Args: {
          _board_id?: string
          _permission: string
          _team_id: string
          _user_id: string
        }
        Returns: string
      }
      has_board_role: {
        Args: {
          _board_id: string
          _role: Database["public"]["Enums"]["team_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_finance_permission: {
        Args: {
          _board_id?: string
          _permission: string
          _team_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_folder_access: {
        Args: { _folder_id: string; _user_id: string }
        Returns: boolean
      }
      has_folder_edit_access: {
        Args: { _folder_id: string; _user_id: string }
        Returns: boolean
      }
      has_module_permission: {
        Args: {
          _permission: string
          _project_id?: string
          _team_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_project_access: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      has_project_edit_access: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_team_role: {
        Args: {
          _role: Database["public"]["Enums"]["team_role"]
          _team_id: string
          _user_id: string
        }
        Returns: boolean
      }
      hub_metrics_by_email: { Args: Record<PropertyKey, never>; Returns: Json }
      increment_release_delivery_attempts: {
        Args: { p_ids: string[] }
        Returns: undefined
      }
      integration_v1_projects_page: {
        Args: {
          _cursor_created_at: string
          _cursor_id: string
          _limit: number
          _team_id: string
          _updated_since: string
        }
        Returns: Json
      }
      integration_v1_teams_page: {
        Args: {
          _cursor_created_at: string
          _cursor_id: string
          _limit: number
          _updated_since: string
        }
        Returns: Json
      }
      is_board_admin_in_team: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_board_admin_or_moderator: {
        Args: { _board_id: string; _user_id: string }
        Returns: boolean
      }
      is_board_frozen: { Args: { _board_id: string }; Returns: boolean }
      is_board_member: {
        Args: { _board_id: string; _user_id: string }
        Returns: boolean
      }
      is_demand_shared: { Args: { demand_id_param: string }; Returns: boolean }
      is_folder_owner: {
        Args: { _folder_id: string; _user_id: string }
        Returns: boolean
      }
      is_note_owner: {
        Args: { _note_id: string; _user_id: string }
        Returns: boolean
      }
      is_note_shared: { Args: { note_id_param: string }; Returns: boolean }
      is_note_shared_with_user: {
        Args: { _note_id: string; _user_id: string }
        Returns: boolean
      }
      is_project_finance_manager: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      is_project_owner: {
        Args: { _project_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_admin: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_admin_or_moderator: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_admin_or_moderator_for_board: {
        Args: { _board_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_admin_strict: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_creator: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_member: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_owner: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      is_team_project_manager: {
        Args: { _team_id: string; _user_id: string }
        Returns: boolean
      }
      join_board_via_share_token: { Args: { p_token: string }; Returns: Json }
      join_team_with_code: { Args: { p_code: string }; Returns: string }
      link_project_board: {
        Args: { _board_id: string; _project_id: string; _valid_from?: string }
        Returns: string
      }
      list_project_client_options: {
        Args: { _team_id: string }
        Returns: {
          id: string
          name: string
        }[]
      }
      match_board_documents: {
        Args: {
          p_board_id: string
          p_embedding: string
          p_limit?: number
          p_min_similarity?: number
        }
        Returns: {
          content: string
          entity_id: string
          entity_type: string
          metadata: Json
          similarity: number
          title: string
        }[]
      }
      mcp_change_board_member: {
        Args: {
          p_board_id: string
          p_expected_role: Database["public"]["Enums"]["team_role"]
          p_new_role?: Database["public"]["Enums"]["team_role"]
          p_user_id: string
        }
        Returns: Json
      }
      mcp_idempotent_write: {
        Args: {
          p_args: Json
          p_idempotency_key?: string
          p_operation: string
          p_request_hash?: string
          p_team_id: string
        }
        Returns: Json
      }
      move_board_demands_to_project: {
        Args: { _demand_ids: string[]; _project_id: string }
        Returns: Json
      }
      password_reset_required: { Args: { _email: string }; Returns: boolean }
      performance_team_id: {
        Args: { _performance_id: string }
        Returns: string
      }
      profile_grants: {
        Args: {
          _board_id: string
          _permission: string
          _team_id: string
          _user_id: string
        }
        Returns: boolean
      }
      promote_to_admin_by_email: {
        Args: { p_email: string }
        Returns: undefined
      }
      propagate_status_to_subdemands: {
        Args: { p_new_status_id: string; p_parent_id: string }
        Returns: Json
      }
      purge_expired_trashed_demands: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      purge_old_read_notifications: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      redeem_trial_coupon: {
        Args: { p_code: string; p_team_id: string }
        Returns: Json
      }
      refresh_overdue_demands: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      register_fcm_token: {
        Args: { p_device_id: string; p_token: string; p_user_agent: string }
        Returns: {
          created_at: string
          device_id: string
          id: string
          last_used_at: string
          token: string
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "fcm_tokens"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reorder_subdemands: {
        Args: { p_ordered_ids: string[]; p_parent_id: string }
        Returns: undefined
      }
      requester_can_read_demand: {
        Args: { _demand: string; _uid: string }
        Returns: boolean
      }
      requester_can_read_work: {
        Args: { _board: string; _creator: string; _team: string; _uid: string }
        Returns: boolean
      }
      reschedule_demand: {
        Args: { p_demand_id: string; p_new_due_date: string; p_reason: string }
        Returns: Json
      }
      resolve_board_demand_status: {
        Args: { _board_id: string; _status_id: string }
        Returns: string
      }
      revoke_finance_permission: {
        Args: { _permission_id: string }
        Returns: undefined
      }
      revoke_platform_api_key: { Args: { _id: string }; Returns: undefined }
      search_index_status: {
        Args: { p_board_id: string }
        Returns: {
          document_count: number
          last_indexed_at: string
        }[]
      }
      seed_team_service_catalog: {
        Args: { _team_id: string }
        Returns: undefined
      }
      set_demand_responsible: {
        Args: { p_demand_id: string; p_user_id: string }
        Returns: Json
      }
      set_member_kind: {
        Args: { _kind: string; _team_id: string; _user_id: string }
        Returns: undefined
      }
      set_project_client: {
        Args: { _client_id: string; _project_id: string }
        Returns: undefined
      }
      set_project_contract_type: {
        Args: { _contract_type_id: string; _project_id: string }
        Returns: undefined
      }
      set_project_finance_enabled: {
        Args: { _enabled: boolean; _project_id: string }
        Returns: undefined
      }
      set_project_member_exclusive: {
        Args: {
          _exclusive: boolean
          _from: string
          _note: string
          _project_id: string
          _user_id: string
        }
        Returns: undefined
      }
      set_project_performance_once: {
        Args: { _performance_id: string; _project_id: string }
        Returns: undefined
      }
      set_project_pro_bono: {
        Args: { _pro_bono: boolean; _project_id: string }
        Returns: undefined
      }
      set_project_pro_bono_details: {
        Args: {
          _budget?: number
          _budget_source?: string
          _pro_bono: boolean
          _project_id: string
          _reason?: string
        }
        Returns: undefined
      }
      set_project_staff: {
        Args: {
          _performance_id: string
          _project_id: string
          _user_ids: string[]
        }
        Returns: undefined
      }
      set_project_status: {
        Args: {
          _effective_date?: string
          _project_id: string
          _reason?: string
          _status: string
        }
        Returns: undefined
      }
      set_project_validity: {
        Args: { _end: string; _project_id: string; _start: string }
        Returns: undefined
      }
      unlink_project_board: {
        Args: { _board_id: string; _project_id: string; _valid_to?: string }
        Returns: undefined
      }
      update_trial_coupon: {
        Args: {
          p_coupon_id: string
          p_description?: string
          p_expires_at?: string
          p_max_uses: number
          p_plan_id: string
          p_propagate?: boolean
          p_trial_days: number
        }
        Returns: Json
      }
      upsert_access_profile: {
        Args: {
          _description: string
          _id: string
          _name: string
          _permissions: string[]
          _team_id: string
        }
        Returns: string
      }
      upsert_demand_meeting: {
        Args: {
          p_create_google_meet: boolean
          p_demand_id: string
          p_ends_at: string
          p_starts_at: string
          p_timezone: string
        }
        Returns: string
      }
      verify_demand_share_token: {
        Args: { p_token: string }
        Returns: {
          demand_id: string
          expires_at: string
          id: string
          is_active: boolean
        }[]
      }
      verify_note_share_token: {
        Args: { p_token: string }
        Returns: {
          expires_at: string
          id: string
          is_active: boolean
          note_id: string
        }[]
      }
    }
    Enums: {
      adjustment_type: "none" | "internal" | "external"
      app_role: "admin" | "member"
      note_share_permission: "viewer" | "editor"
      team_role: "admin" | "moderator" | "requester" | "executor"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      adjustment_type: ["none", "internal", "external"],
      app_role: ["admin", "member"],
      note_share_permission: ["viewer", "editor"],
      team_role: ["admin", "moderator", "requester", "executor"],
    },
  },
} as const
