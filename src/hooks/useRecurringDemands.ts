import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { calculateNextRunDate } from "@/lib/recurrence";

export interface RecurringDemandInput {
  team_id: string;
  board_id: string;
  title: string;
  description?: string | null;
  priority?: string;
  status_id: string;
  service_id?: string | null;
  assignee_ids?: string[];
  frequency: "daily" | "weekly" | "biweekly" | "monthly" | "yearly";
  weekdays?: number[];
  day_of_month?: number | null;
  start_date: string;
  end_date?: string | null;
}

export function useRecurringDemands(boardId?: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["recurring-demands", boardId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("recurring_demands")
        .select("*")
        .eq("board_id", boardId!)
        .eq("is_active", true)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data;
    },
    enabled: !!user && !!boardId,
  });
}

export function useCreateRecurringDemand() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: RecurringDemandInput) => {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) throw new Error("Usuário não autenticado");

      // Calculate next_run_date based on frequency and start_date
      const nextRunDate = calculateNextRunDate(
        input.frequency,
        input.start_date,
        input.weekdays,
        input.day_of_month
      );

      const { data, error } = await supabase
        .from("recurring_demands")
        .insert({
          team_id: input.team_id,
          board_id: input.board_id,
          created_by: userId,
          title: input.title,
          description: input.description || null,
          priority: input.priority || "média",
          status_id: input.status_id,
          service_id: input.service_id || null,
          assignee_ids: input.assignee_ids || [],
          frequency: input.frequency,
          weekdays: input.weekdays || [],
          day_of_month: input.day_of_month || null,
          start_date: input.start_date,
          end_date: input.end_date || null,
          next_run_date: nextRunDate,
        })
        .select()
        .maybeSingle();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recurring-demands"] });
    },
  });
}

export interface RecurringDemandUpdate {
  id: string;
  title?: string;
  description?: string | null;
  priority?: string;
  frequency?: "daily" | "weekly" | "biweekly" | "monthly" | "yearly";
  weekdays?: number[];
  day_of_month?: number | null;
  start_date?: string;
  end_date?: string | null;
}

export function useUpdateRecurringDemand() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: RecurringDemandUpdate) => {
      const { id, ...fields } = input;

      // Recalculate next_run_date if schedule fields changed
      const updateData: Record<string, any> = { ...fields };
      if (fields.frequency || fields.weekdays || fields.day_of_month || fields.start_date) {
        // We need current data to fill in missing fields
        const { data: current } = await supabase
          .from("recurring_demands")
          .select("*")
          .eq("id", id)
          .single();

        if (current) {
          const freq = fields.frequency || current.frequency;
          const start = fields.start_date || current.start_date;
          const wdays = fields.weekdays ?? current.weekdays;
          const dom = fields.day_of_month !== undefined ? fields.day_of_month : current.day_of_month;
          updateData.next_run_date = calculateNextRunDate(freq, start, wdays, dom);
        }
      }

      const { data, error } = await supabase
        .from("recurring_demands")
        .update(updateData as never)
        .eq("id", id)
        .select()
        .maybeSingle();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recurring-demands"] });
    },
  });
}

export function useDeleteRecurringDemand() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase
        .from("recurring_demands")
        .update({ is_active: false })
        .eq("id", id)
        .select("id");

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error(
          "Você não tem permissão para cancelar este agendamento. Peça a um administrador do quadro."
        );
      }
    },

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recurring-demands"] });
    },
  });
}

export { calculateNextRunDate } from "@/lib/recurrence";
