"use client"

import type React from "react"

import { useState, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useToast } from "@/components/ui/use-toast"
import { handleApiError, authHeaders } from "@/lib/api-utils"
import { Upload, FileSpreadsheet, X, AlertCircle, CheckCircle, ArrowLeft } from "lucide-react"
import { Progress } from "@/components/ui/progress"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { TemplateDownload } from "./template-download"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

interface ImportEmployeesModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type PreviewData = {
  name: string
  employeeCode: string
  jobTitle: string
  branch: string
  daysTaken: number
  daysRemaining: number
  isNew?: boolean
  rightToWork?: { ok: boolean; text: string }
}

export function ImportEmployeesModal({ open, onOpenChange }: ImportEmployeesModalProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [dragActive, setDragActive] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [importResults, setImportResults] = useState<{
    success: number
    errors: { row: number; message: string }[]
  } | null>(null)
  const [previewData, setPreviewData] = useState<PreviewData[]>([])
  const [showPreview, setShowPreview] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const queryClient = useQueryClient()

  // Handle file selection
  const handleFileSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return

    const file = files[0]
    // Check file type
    const validTypes = [
      "text/csv",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/csv",
      "application/x-csv",
      "text/x-csv",
      "text/comma-separated-values",
      "application/excel",
    ]

    if (
      !validTypes.includes(file.type) &&
      !file.name.endsWith(".csv") &&
      !file.name.endsWith(".xls") &&
      !file.name.endsWith(".xlsx")
    ) {
      toast({
        title: "Invalid file type",
        description: "Please upload a CSV or Excel file",
        variant: "destructive",
      })
      return
    }

    // Check file size (limit to 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "File too large",
        description: "Please upload a file smaller than 5MB",
        variant: "destructive",
      })
      return
    }

    setSelectedFile(file)
    setImportResults(null)
    setShowPreview(false)
    setPreviewData([])
  }

  // Handle drag events
  const handleDrag = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()

    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true)
    } else if (e.type === "dragleave") {
      setDragActive(false)
    }
  }

  // Handle drop event
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelect(e.dataTransfer.files)
    }
  }

  // Handle file input change
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    handleFileSelect(e.target.files)
  }

  // Handle file upload button click
  const handleFileInputClick = () => {
    fileInputRef.current?.click()
  }

  // Handle preview generation
  const handlePreview = async () => {
    if (!selectedFile) return

    setPreviewLoading(true)

    try {
      // Create form data
      const formData = new FormData()
      formData.append("file", selectedFile)
      formData.append("preview", "true")

      // Get preview data
      const response = await fetch("/api/import/employees/preview", {
        headers: await authHeaders(),
        method: "POST",
        body: formData,
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || "Failed to preview employees")
      }

      const result = await response.json()
      setPreviewData(result.data || [])
      setShowPreview(true)
    } catch (error) {
      toast({
        title: "Preview failed",
        description: handleApiError(error),
        variant: "destructive",
      })
    } finally {
      setPreviewLoading(false)
    }
  }

  // Handle file upload
  const handleUpload = async () => {
    if (!selectedFile) return

    setIsUploading(true)
    setUploadProgress(0)

    try {
      // Create form data
      const formData = new FormData()
      formData.append("file", selectedFile)

      // Simulate progress updates
      const progressInterval = setInterval(() => {
        setUploadProgress((prev) => {
          const newProgress = prev + Math.random() * 15
          return newProgress > 90 ? 90 : newProgress
        })
      }, 200)

      // Upload file
      const response = await fetch("/api/import/employees", {
        headers: await authHeaders(),
        method: "POST",
        body: formData,
      })

      clearInterval(progressInterval)
      setUploadProgress(100)

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || "Failed to import employees")
      }

      const result = await response.json()

      setImportResults({
        success: result.success,
        errors: result.errors || [],
      })

      // Refresh employee list
      queryClient.invalidateQueries({ queryKey: ["employees"] })

      toast({
        title: "Import successful",
        description: `Successfully imported ${result.success} employees`,
      })

      // Hide preview after successful import
      setShowPreview(false)
    } catch (error) {
      toast({
        title: "Import failed",
        description: handleApiError(error),
        variant: "destructive",
      })
    } finally {
      // Small delay to show 100% progress
      setTimeout(() => {
        setIsUploading(false)
      }, 500)
    }
  }

  // Handle template download
  const handleDownloadTemplate = async (format: "csv" | "excel") => {
    try {
      const response = await fetch(`/api/templates/employee-import?format=${format}`, { headers: await authHeaders() })

      if (!response.ok) {
        throw new Error("Failed to download template")
      }

      // Get filename from Content-Disposition header if available
      let filename = `employee-import-template.${format === "csv" ? "csv" : "xlsx"}`
      const contentDisposition = response.headers.get("Content-Disposition")
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="(.+)"/)
        if (filenameMatch && filenameMatch[1]) {
          filename = filenameMatch[1]
        }
      }

      // Create a blob from the response
      const blob = await response.blob()

      // Create a download link and trigger the download
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.style.display = "none"
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()

      // Clean up
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)

      toast({
        title: "Template downloaded",
        description: `${format.toUpperCase()} template has been downloaded.`,
      })
    } catch (error) {
      toast({
        title: "Download failed",
        description: handleApiError(error),
        variant: "destructive",
      })
    }
  }

  // Reset state when modal closes
  const handleCloseModal = () => {
    if (!isUploading) {
      setSelectedFile(null)
      setImportResults(null)
      setUploadProgress(0)
      setShowPreview(false)
      setPreviewData([])
      onOpenChange(false)
    }
  }

  // Go back from preview to file selection
  const handleBackFromPreview = () => {
    setShowPreview(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleCloseModal}>
      <DialogContent className={showPreview ? "sm:max-w-[800px]" : "sm:max-w-[550px]"}>
        <DialogHeader>
          <DialogTitle>Import employees</DialogTitle>
          <DialogDescription>
            {showPreview
              ? "Review the data before importing. Click 'Import employees' to confirm."
              : "Upload a CSV or Excel file to import employees. Download a template to get started."}
          </DialogDescription>
        </DialogHeader>

        {showPreview ? (
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <Button variant="outline" size="sm" className="gap-2" onClick={handleBackFromPreview}>
                <ArrowLeft className="h-4 w-4" />
                Back to File Selection
              </Button>
              <div className="text-sm text-muted-foreground">
                Showing preview of {previewData.length} employees from {selectedFile?.name}
              </div>
            </div>

            {previewData.some((r) => r.rightToWork && !r.rightToWork.ok) && (
              <p className="rounded-2xl bg-destructive-soft px-4 py-3 text-sm text-destructive">
                {previewData.filter((r) => r.rightToWork && !r.rightToWork.ok).length} row(s) have right to work details
                that aren&apos;t valid and will be skipped. Fix them, or clear Check Type and Right to Work Expiry to
                add them without it.
              </p>
            )}
            <div className="border rounded-md overflow-hidden">
              <div className="max-h-[400px] overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Job title</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Leave</TableHead>
                      <TableHead>Right to work</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewData.length > 0 ? (
                      previewData.map((row, index) => (
                        <TableRow key={index}>
                          <TableCell>
                            <span className="block font-medium">{row.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {row.employeeCode}
                              {row.isNew === false ? " · already in the app" : row.isNew ? " · new" : ""}
                            </span>
                          </TableCell>
                          <TableCell>{row.jobTitle}</TableCell>
                          <TableCell>{row.branch}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {row.daysTaken} taken · {row.daysRemaining} left
                          </TableCell>
                          <TableCell
                            className={
                              row.rightToWork && !row.rightToWork.ok
                                ? "text-xs font-medium text-destructive"
                                : "text-xs"
                            }
                          >
                            {row.rightToWork?.text ?? "—"}
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-4">
                          No data to preview
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Progress bar */}
            {isUploading && (
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span>Uploading...</span>
                  <span>{Math.round(uploadProgress)}%</span>
                </div>
                <Progress value={uploadProgress} className="h-2" />
              </div>
            )}

            {/* Import results */}
            {importResults && (
              <div className="space-y-2">
                <Alert variant="success">
                  <CheckCircle className="h-4 w-4" />
                  <AlertTitle>Import completed</AlertTitle>
                  <AlertDescription>Successfully imported {importResults.success} employees.</AlertDescription>
                </Alert>

                {importResults.errors.length > 0 && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Some rows could not be imported</AlertTitle>
                    <AlertDescription>
                      <div className="mt-2 max-h-32 overflow-y-auto">
                        <ul className="list-disc list-inside space-y-1">
                          {importResults.errors.map((error, index) => (
                            <li key={index}>
                              Row {error.row}: {error.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Template download buttons */}
            <div className="flex justify-end">
              <TemplateDownload onDownload={handleDownloadTemplate} />
            </div>

            {/* File upload area */}
            <div
              className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors duration-200 ${
                dragActive ? "border-primary bg-primary-soft/60" : "border-border hover:border-foreground/20"
              }`}
              onDragEnter={handleDrag}
              onDragOver={handleDrag}
              onDragLeave={handleDrag}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xls,.xlsx"
                className="hidden"
                onChange={handleFileInputChange}
              />

              {selectedFile ? (
                <div className="flex flex-col items-center gap-2">
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-success-soft text-success">
                    <FileSpreadsheet className="h-6 w-6" />
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{selectedFile.name}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 rounded-full"
                      onClick={() => setSelectedFile(null)}
                      disabled={isUploading || previewLoading}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <span className="text-sm text-muted-foreground">{(selectedFile.size / 1024).toFixed(2)} KB</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-card text-muted-foreground shadow-card">
                    <Upload className="h-5 w-5" />
                  </span>
                  <p className="text-sm font-medium">
                    Drag and drop your file here, or{" "}
                    <button
                      type="button"
                      className="text-primary-text hover:underline focus:outline-none"
                      onClick={handleFileInputClick}
                    >
                      browse
                    </button>
                  </p>
                  <p className="text-xs text-muted-foreground">Supports CSV and Excel files up to 5MB</p>
                </div>
              )}
            </div>

            {/* Required columns info */}
            <div className="text-sm text-muted-foreground">
              <p className="font-medium mb-1">Column information:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>Full Name (required)</li>
                <li>Employee Code (optional, will be auto-generated if empty)</li>
                <li>Job Title (optional, defaults to &quot;Unspecified&quot;)</li>
                <li>Branch (optional, defaults to &quot;Unassigned&quot;)</li>
                <li>Days Taken (optional, defaults to 0)</li>
                <li>Days Remaining (optional, defaults to 28)</li>
                <li>
                  Check Type (optional): British or Irish citizen, Permanent permission, Time-limited permission or
                  Pending application. Anyone without it shows under Documents → No dates
                </li>
                <li>
                  Right to Work Expiry: when their permission ends (time-limited), or the date to check again (pending
                  application); dd/mm/yyyy
                </li>
                <li>Sponsored and 20 Hours (optional): yes or no</li>
              </ul>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={handleCloseModal} disabled={isUploading || previewLoading}>
            Cancel
          </Button>
          {showPreview ? (
            <Button onClick={handleUpload} disabled={isUploading || previewData.length === 0}>
              {isUploading ? "Importing…" : "Import employees"}
            </Button>
          ) : (
            <Button onClick={handlePreview} disabled={!selectedFile || previewLoading}>
              {previewLoading ? "Generating Preview..." : "Preview data"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
