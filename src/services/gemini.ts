import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export interface FaceBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export async function detectFaces(base64Image: string, mimeType: string): Promise<FaceBox[]> {
  const model = "gemini-3-flash-preview";
  
  const prompt = "Detect all human faces in this image. Return the bounding boxes for each face. Do not identify people, just find the faces.";

  try {
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                data: base64Image.split(",")[1],
                mimeType: mimeType,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              box_2d: {
                type: Type.ARRAY,
                items: { type: Type.NUMBER },
                description: "[ymin, xmin, ymax, xmax] in normalized coordinates (0-1000)",
              },
            },
            required: ["box_2d"],
          },
        },
      },
    });

    const text = response.text;
    if (!text) return [];

    const data = JSON.parse(text);
    return data.map((item: any) => ({
      ymin: item.box_2d[0],
      xmin: item.box_2d[1],
      ymax: item.box_2d[2],
      xmax: item.box_2d[3],
    }));
  } catch (error) {
    console.error("Error detecting faces:", error);
    return [];
  }
}
