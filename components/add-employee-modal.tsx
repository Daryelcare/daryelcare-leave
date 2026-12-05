"use client"

import { useState } from "react"
import { ShieldCheck } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { DatePicker } from "@/components/ui/date-picker"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/components/ui/use-toast"
import { fetchWithAuth, handleApiError } from "@/lib/api-utils"
import { useBranches } from "@/hooks/use-branches"
import { toUkDate } from "@/lib/dates"

const CHECK_TYPES = [
  { id: "british_irish", label: "British or Irish citizen", hint: "No date needed. Never due again." },
  {
    id: "indefinite",
    label: "Permanent permission",
    hint: "Indefinite leave to remain or EU settled status. Never due again.",
  },
  {
    id: "time_limited",
    label: "Time-limited permission",
    hint: "Visa, pre-settled status, eVisa or BRP with an end date.",
  },
  { id: "pending_application", label: "Pending application", hint: "Employer Checking Service result." },
] as const
type CheckType = (typeof CHECK_TYPES)[number]["id"]
const needsDate = (t: string | undefined) => t === "time_limited" || t === "pending_application"
const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

// Form schema
const formSchema = z
  .object({
    name: z.string().min(2, { message: "Name must be at least 2 characters." }),
    employeeCode: z.string().min(2, { message: "Employee code is required." }),
    jobTitle: z.string().min(2, { message: "Job title is required." }),
    branch: z.string().min(1, { message: "Branch is required." }),
    totalLeaveDays: z.coerce
      .number<number>()
      .int({ message: "Whole days only." })
      .min(0, { message: "Can't be below 0." })
      .max(366, { message: "Can't be more than 366." }),
    hours: z.coerce.number<number>().optional(),
    email: z.string().email({ message: "Invalid email address" }).optional().or(z.literal("")),
    phone: z.string().optional().or(z.literal("")),
    // Right to work: required for every new employee
    checkType: z.enum(["british_irish", "indefinite", "time_limited", "pending_application"], {
      message: "Choose their right to work check type.",
    }),
    rtwExpiry: z.date().optional(),
    isSponsored: z.boolean(),
    is20Hours: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (!needsDate(v.checkType)) return
    if (!v.rtwExpiry) {
      ctx.addIssue({
        code: "custom",
        path: ["rtwExpiry"],
        message:
          v.checkType === "time_limited"
            ? "Enter when their permission to work ends."
            : "Enter the date to check again (6 months after the check).",
      })
    } else if (v.rtwExpiry <= startOfToday()) {
      ctx.addIssue({
        code: "custom",
        path: ["rtwExpiry"],
        message: "This date has already passed. Check it before adding them.",
      })
    }
  })

// What the form fields hold, and what validation turns them into
type FormInput = z.input<typeof formSchema>
type FormValues = z.output<typeof formSchema>

interface AddEmployeeModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AddEmployeeModal({ open, onOpenChange }: AddEmployeeModalProps) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const {
    data: branches = [],
    isLoading: isLoadingBranches,
    isError: isBranchesError,
    error: branchesError,
  } = useBranches()

  // Initialize form
  const form = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      employeeCode: "",
      jobTitle: "",
      branch: "",
      totalLeaveDays: 28,
      hours: undefined,
      email: "",
      phone: "",
      checkType: undefined as unknown as CheckType,
      rtwExpiry: undefined,
      isSponsored: false,
      is20Hours: false,
    },
  })
  const checkType = form.watch("checkType")
  const isSponsored = form.watch("isSponsored")

  // Handle form submission
  const onSubmit = async (data: FormValues) => {
    setIsSubmitting(true)
    try {
      await fetchWithAuth("/api/employees", {
        method: "POST",
        body: JSON.stringify({
          ...data,
          rtwExpiry:
            needsDate(data.checkType) && data.rtwExpiry
              ? toUkDate(Date.UTC(data.rtwExpiry.getFullYear(), data.rtwExpiry.getMonth(), data.rtwExpiry.getDate()))
              : null,
          is20Hours: data.isSponsored && data.is20Hours,
        }),
      })

      toast({
        title: "Success",
        description: "Employee added successfully",
      })

      // Reset form
      form.reset()

      // Close modal
      onOpenChange(false)

      // Refresh employee list and documents
      queryClient.invalidateQueries({ queryKey: ["employees"] })
      queryClient.invalidateQueries({ queryKey: ["documents-tracker"] })
      queryClient.invalidateQueries({ queryKey: ["documents"] })
      queryClient.invalidateQueries({ queryKey: ["dashboard"] })
    } catch (error) {
      toast({
        title: "Couldn't add employee",
        description: handleApiError(error),
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Add employee</DialogTitle>
          <DialogDescription>Enter the details of the new employee.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Full name</FormLabel>
                  <FormControl>
                    <Input placeholder="John Doe" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="employeeCode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Employee code</FormLabel>
                  <FormControl>
                    <Input placeholder="EMP001" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="jobTitle"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Job title</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g. Care Assistant" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="branch"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Branch</FormLabel>
                  <Select onValueChange={field.onChange} defaultValue={field.value} disabled={isLoadingBranches}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a branch" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {branches.map((branch) => (
                        <SelectItem key={branch.id} value={branch.name}>
                          {branch.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                  {isBranchesError && (
                    <div className="text-sm text-destructive mt-1">
                      Error loading branches: {handleApiError(branchesError)}
                    </div>
                  )}
                </FormItem>
              )}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="totalLeaveDays"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Annual allowance (days)</FormLabel>
                    <FormControl>
                      <Input type="number" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="hours"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hours</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        placeholder="Weekly hours"
                        {...field}
                        value={field.value === undefined ? "" : field.value}
                        onChange={(e) => {
                          const value = e.target.value === "" ? undefined : Number.parseInt(e.target.value, 10)
                          field.onChange(value)
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Email <span className="font-normal text-muted-foreground">(optional)</span>
                  </FormLabel>
                  <FormControl>
                    <Input type="email" placeholder="john.doe@example.com" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="phone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Phone <span className="font-normal text-muted-foreground">(optional)</span>
                  </FormLabel>
                  <FormControl>
                    <Input placeholder="+1234567890" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <section aria-labelledby="add-employee-rtw" className="space-y-4 rounded-2xl bg-background p-4">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <h3 id="add-employee-rtw" className="text-sm font-bold">
                    Right to work
                  </h3>
                  <p className="text-xs text-muted-foreground">Required before they can be added.</p>
                </div>
              </div>
              <FormField
                control={form.control}
                name="checkType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Check type</FormLabel>
                    <Select
                      onValueChange={(v) => {
                        field.onChange(v)
                        if (!needsDate(v)) form.setValue("rtwExpiry", undefined)
                      }}
                      value={field.value ?? ""}
                    >
                      <FormControl>
                        <SelectTrigger aria-label="Right to work check type">
                          <SelectValue placeholder="Choose a check type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {CHECK_TYPES.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {checkType && (
                      <p className="text-xs text-muted-foreground">
                        {CHECK_TYPES.find((t) => t.id === checkType)?.hint}
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
              {needsDate(checkType) && (
                <FormField
                  control={form.control}
                  name="rtwExpiry"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {checkType === "time_limited"
                          ? "Permission ends on"
                          : "Check again by (6 months after the check)"}
                      </FormLabel>
                      <FormControl>
                        <DatePicker value={field.value ?? undefined} onChange={field.onChange} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="isSponsored"
                  render={({ field }) => (
                    <FormItem className="flex h-full flex-row items-center space-x-2 rounded-2xl bg-card px-3 py-2.5">
                      <div className="flex-1">
                        <FormLabel className="text-sm">Sponsored</FormLabel>
                      </div>
                      <FormControl>
                        <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Sponsored" />
                      </FormControl>
                    </FormItem>
                  )}
                />
                {isSponsored && (
                  <FormField
                    control={form.control}
                    name="is20Hours"
                    render={({ field }) => (
                      <FormItem className="flex h-full flex-row items-center space-x-2 rounded-2xl bg-card px-3 py-2.5">
                        <div className="flex-1">
                          <FormLabel className="text-sm">20 hours limit</FormLabel>
                        </div>
                        <FormControl>
                          <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="20 hours limit" />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                )}
              </div>
            </section>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Adding…" : "Add employee"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
